import { Prisma, prisma } from "@mtm/database";
import {
  Account,
  type AccountBalances,
  type BusinessDay,
  CAPITAL_EXPENSE_CATEGORIES,
  businessDayToDate,
} from "@mtm/domain";

/**
 * What the two accounts hold, and what moved through them.
 *
 * Balances are aggregated by the database rather than by loading every entry:
 * the journal only grows, and the sum must stay as cheap in five years as it is
 * today.
 */

export async function accountBalances(asOf?: BusinessDay): Promise<AccountBalances> {
  const rows = await prisma.ledgerEntry.groupBy({
    by: ["account"],
    ...(asOf ? { where: { date: { lte: businessDayToDate(asOf) } } } : {}),
    _sum: { amount: true },
  });

  let cash = 0;
  let maintenanceFund = 0;
  for (const row of rows) {
    if (row.account === Account.CASH) cash = row._sum.amount ?? 0;
    else maintenanceFund = row._sum.amount ?? 0;
  }
  return { cash, maintenanceFund, total: cash + maintenanceFund };
}

/**
 * Opening, closing and current balances in one journal scan.
 *
 * The cashbook used to fire three independent groupBys for the same table.
 * One pass keeps the page cost linear in ledger size rather than tripled.
 */
export async function cashbookBalances(
  openingAsOf: BusinessDay,
  closingAsOf: BusinessDay,
): Promise<{
  readonly current: AccountBalances;
  readonly opening: AccountBalances;
  readonly closing: AccountBalances;
}> {
  const rows = await prisma.$queryRaw<
    {
      account: string;
      current_sum: bigint;
      opening_sum: bigint;
      closing_sum: bigint;
    }[]
  >(
    Prisma.sql`
      SELECT
        account,
        COALESCE(SUM(amount), 0)::bigint AS current_sum,
        COALESCE(SUM(CASE WHEN date <= ${openingAsOf}::date THEN amount ELSE 0 END), 0)::bigint AS opening_sum,
        COALESCE(SUM(CASE WHEN date <= ${closingAsOf}::date THEN amount ELSE 0 END), 0)::bigint AS closing_sum
      FROM ledger_entries
      GROUP BY account
    `,
  );

  type MutableBalances = {
    cash: number;
    maintenanceFund: number;
    total: number;
  };
  const empty = (): MutableBalances => ({ cash: 0, maintenanceFund: 0, total: 0 });
  const current = empty();
  const opening = empty();
  const closing = empty();

  for (const row of rows) {
    const key = row.account === Account.CASH ? "cash" : "maintenanceFund";
    current[key] = Number(row.current_sum);
    opening[key] = Number(row.opening_sum);
    closing[key] = Number(row.closing_sum);
  }

  for (const balances of [current, opening, closing]) {
    balances.total = balances.cash + balances.maintenanceFund;
  }

  return { current, opening, closing };
}

/**
 * Money in and out over a period, summed by the database.
 *
 * Each line counts on the side its original fell: a reversal of takings lowers
 * money in rather than raising money out, so a day recorded and voided within
 * the period brought in nothing and paid out nothing. Across both accounts a
 * transfer is neither — the money stayed in the operation — and is left out.
 * On one account it is what it looks like: money arriving or leaving.
 */
export interface CashflowTotals {
  readonly moneyIn: number;
  readonly moneyOut: number;
  readonly net: number;
}

export async function cashflowTotals(
  from: BusinessDay,
  to: BusinessDay,
  account?: Account,
): Promise<CashflowTotals> {
  // The bounds are cast to `date`, not bound as timestamps: `date` is a DATE
  // column, and letting PostgreSQL widen it to the session's time zone would
  // move the window by a day on any server that is not running in UTC.
  const scope = account
    ? Prisma.sql`AND e.account = ${account}::"Account"`
    : Prisma.sql`AND COALESCE(o.kind, e.kind) <> 'TRANSFER'`;
  const rows = await prisma.$queryRaw<{ money_in: bigint; money_out: bigint }[]>(
    Prisma.sql`
      SELECT
        COALESCE(SUM(CASE WHEN COALESCE(o.amount, e.amount) > 0 THEN e.amount ELSE 0 END), 0)::bigint AS money_in,
        COALESCE(SUM(CASE WHEN COALESCE(o.amount, e.amount) < 0 THEN -e.amount ELSE 0 END), 0)::bigint AS money_out
      FROM ledger_entries e
      LEFT JOIN ledger_entries o ON o.id = e."reversesId"
      WHERE e.date >= ${from}::date
        AND e.date <= ${to}::date
        ${scope}
    `,
  );
  const moneyIn = Number(rows[0]?.money_in ?? 0);
  const moneyOut = Number(rows[0]?.money_out ?? 0);
  return { moneyIn, moneyOut, net: moneyIn - moneyOut };
}

/**
 * Cumulative revenue and operating expenses across the whole history.
 *
 * Buying a motorcycle is capital spent, not an operating cost: it is already in
 * the fleet's value, and counting it here too would have the capital screen
 * report a loss on the day a partner's money became a motorcycle.
 */
export async function lifetimeTotals() {
  const [revenue, expenses] = await Promise.all([
    prisma.revenue.aggregate({ where: { voidedAt: null }, _sum: { amount: true } }),
    prisma.expense.aggregate({
      where: { voidedAt: null, category: { notIn: [...CAPITAL_EXPENSE_CATEGORIES] } },
      _sum: { amount: true },
    }),
  ]);
  return {
    cumulativeRevenue: revenue._sum.amount ?? 0,
    cumulativeExpenses: expenses._sum.amount ?? 0,
  };
}
