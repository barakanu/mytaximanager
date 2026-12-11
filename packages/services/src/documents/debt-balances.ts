import { Prisma, prisma } from "@mtm/database";
import {
  type Account,
  type BusinessDay,
  type DebtDue,
  type DebtType,
  type DriverStatus,
  type DebtStanding,
  dateToBusinessDay,
  debtStanding,
  isFleetLiability,
  rankByUrgency,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { operatingTerms } from "../shared/terms";

/**
 * What is still owed on each debt, both ways, and the lists a screen reads.
 *
 * The outstanding balance is never stored: like every other balance in this
 * application it is the initial amount less the sum of live repayments, so it
 * cannot drift from the detail behind it — and that sum is written once, in
 * SQL (`liveRepayments`), for every read below and for the judgement of a new
 * repayment.
 *
 * A written-off advance is owed by nobody: its outstanding balance is none,
 * it is on no open list and in no total, and what was written off is what the
 * rule said was still owed when it was — which cannot move afterwards, since
 * the database refuses a repayment on it and the void of one.
 */

export const REPAYMENT_SELECTION = {
  id: true,
  date: true,
  amount: true,
  account: true,
  note: true,
  lineageId: true,
  correctsId: true,
  voidedAt: true,
  voidReason: true,
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
} satisfies Prisma.RepaymentSelect;

const DEBT_SELECTION = {
  id: true,
  type: true,
  counterparty: true,
  initialAmount: true,
  contractedOn: true,
  dueOn: true,
  description: true,
  lineageId: true,
  correctsId: true,
  clientMutationId: true,
  voidedAt: true,
  voidReason: true,
  writtenOffAt: true,
  writeOffReason: true,
  driver: { select: { id: true, name: true, status: true } },
  createdBy: { select: { id: true, name: true } },
  voidedBy: { select: { id: true, name: true } },
  writtenOffBy: { select: { id: true, name: true } },
  expense: { select: { id: true, description: true } },
  revenue: { select: { id: true, date: true, motorcycle: { select: { number: true } } } },
  repayments: { select: REPAYMENT_SELECTION, orderBy: [{ date: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.DebtSelect;

type DebtRow = Prisma.DebtGetPayload<{ select: typeof DEBT_SELECTION }>;
type RepaymentRow = DebtRow["repayments"][number];

export interface DebtRecord extends Omit<DebtRow, "repayments"> {
  /** Live repayments, oldest first. These are what the balance is made of. */
  readonly repayments: readonly RepaymentRow[];
  /**
   * Every repayment, live and cancelled, oldest first: the debt's page lists
   * them together, the cancelled ones kept so a correction stays explicable.
   */
  readonly repaymentTrail: readonly RepaymentRow[];
  readonly repaid: number;
  /** Nothing on a written-off advance: it is owed by nobody. */
  readonly outstanding: number;
  /** What was written off: what was still owed when it was, else nothing. */
  readonly writtenOff: number;
  /** Derived: the repayments cover the initial amount. */
  readonly isSettled: boolean;
  /** The day the last repayment landed, when the debt is settled. */
  readonly settledOn: BusinessDay | null;
}

/**
 * The account an advance left or a cash loan arrived in, or null for a
 * supplier balance.
 *
 * It is not a column on the debt: it lives only on the line that moved the
 * money, so a correction that should keep it reads it from there.
 */
export async function getDebtAccount(debtId: string): Promise<Account | null> {
  const line = await prisma.ledgerEntry.findFirst({
    where: { debtId, kind: "LOAN", reversesId: null },
    orderBy: { createdAt: "asc" },
    select: { account: true },
  });
  return line?.account ?? null;
}

/**
 * What a debt has actually been repaid, and when the last repayment landed:
 * the one balance rule, said once, in SQL, for every read that asks what is
 * still owed — a list, a total, one debt's page, a repayment's judgement.
 *
 * A voided repayment does not count. Nothing adds repayments up anywhere
 * else: a debt read with its repayments for display takes its figures from
 * here (`toDebtView`), never from the rows it happens to have loaded.
 *
 * Joins to a query that has aliased `debts` as `d`, and gives it `live.repaid`
 * (zero when nothing was repaid) and `live."lastOn"` (the day of the last
 * repayment, null when there is none) — as the books read today, or, given a
 * day, counting only the repayments dated by the end of it. The aggregate has no GROUP BY, so the
 * lateral yields exactly one row per debt: joining it never drops a debt and
 * never duplicates one, which is what `debtHistory`'s `COUNT(*) OVER ()`
 * relies on.
 *
 * Stays private to this file: it reaches out to `d.id` from inside, so a
 * caller that has not aliased the table that way breaks at runtime, in SQL.
 */
function liveRepayments(through: BusinessDay | null = null): Prisma.Sql {
  return Prisma.sql`
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(r.amount), 0)::bigint AS repaid, MAX(r.date) AS "lastOn"
      FROM repayments r
      WHERE r."debtId" = d.id AND r."voidedAt" IS NULL
        ${through === null ? Prisma.empty : Prisma.sql`AND r.date <= ${through}::date`}
    ) live
  `;
}

interface Balance {
  readonly repaid: number;
  readonly lastOn: Date | null;
}

type BalanceRow = { id: string; repaid: bigint; lastOn: Date | null };

function balanceMap(rows: readonly BalanceRow[]): Map<string, Balance> {
  return new Map(rows.map((row) => [row.id, { repaid: Number(row.repaid), lastOn: row.lastOn }]));
}

/** The balance of each debt named, by the one rule. */
async function balancesOf(ids: readonly string[]): Promise<Map<string, Balance>> {
  if (ids.length === 0) return new Map();
  return balanceMap(
    await prisma.$queryRaw<BalanceRow[]>(Prisma.sql`
      SELECT d.id, live.repaid, live."lastOn"
      FROM debts d
      ${liveRepayments()}
      WHERE d.id = ANY(${ids}::uuid[])
    `),
  );
}

/**
 * A debt as a screen reads it: its repayments split into those that stand and
 * those cancelled, kept so a correction stays explicable, and its balance as
 * the one rule computed it.
 *
 * Whether a debt is settled is derived, never stored: a stored flag can
 * disagree with the repayments behind it, and then nobody knows which to
 * believe. A voided debt is not settled — nothing was repaid, the debt never
 * existed.
 */
function toDebtView(debt: DebtRow, balance: Balance | undefined): DebtRecord {
  const repaid = balance?.repaid ?? 0;
  const owed = Math.max(0, debt.initialAmount - repaid);
  const writtenOff = debt.writtenOffAt ? owed : 0;
  const outstanding = owed - writtenOff;
  const isSettled = !debt.voidedAt && owed === 0;
  return {
    ...debt,
    repayments: debt.repayments.filter((repayment) => !repayment.voidedAt),
    repaymentTrail: debt.repayments,
    repaid,
    outstanding,
    writtenOff,
    isSettled,
    settledOn: isSettled && balance?.lastOn ? dateToBusinessDay(balance.lastOn) : null,
  };
}

/** Debt rows with their balances, in the order they came. */
async function withBalances(debts: readonly DebtRow[]): Promise<DebtRecord[]> {
  const balances = await balancesOf(debts.map((debt) => debt.id));
  return debts.map((debt) => toDebtView(debt, balances.get(debt.id)));
}

export async function getDebt(debtId: string): Promise<DebtRecord> {
  const debt = await prisma.debt.findUnique({ where: { id: debtId }, select: DEBT_SELECTION });
  if (!debt) throw notFound("debt.one");
  const [record] = await withBalances([debt]);
  return record!;
}

/**
 * What is still owed on one debt, by the one rule, read inside the caller's
 * transaction — behind the debt's lock, for a repayment judged against it.
 */
export async function outstandingOn(tx: Prisma.TransactionClient, debtId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ outstanding: bigint }[]>(Prisma.sql`
    SELECT (d."initialAmount" - live.repaid)::bigint AS outstanding
    FROM debts d
    ${liveRepayments()}
    WHERE d.id = ${debtId}::uuid
  `);
  if (!row) throw notFound("debt.one");
  return Number(row.outstanding);
}

/**
 * What deciding whether a debt is late needs, read off a stored row: its due
 * `date` column as the business day it is, its void as a yes or no.
 */
export function debtDue(row: {
  readonly voidedAt: Date | null;
  readonly isSettled: boolean;
  readonly writtenOffAt?: Date | null;
  readonly dueOn: Date | null;
}): DebtDue {
  return {
    isVoided: row.voidedAt !== null,
    isSettled: row.isSettled,
    isWrittenOff: row.writtenOffAt != null,
    dueOn: row.dueOn === null ? null : dateToBusinessDay(row.dueOn),
  };
}

/** A debt's driver as a summary names them, and whether they have left the fleet. */
interface DebtDriver {
  readonly id: string;
  readonly name: string;
  readonly status: DriverStatus;
}

/** A debt with something still owed on it, and only what a summary shows of it. */
export interface OutstandingDebt {
  readonly id: string;
  readonly type: DebtType;
  readonly counterparty: string | null;
  readonly driver: DebtDriver | null;
  readonly initialAmount: number;
  readonly repaid: number;
  readonly outstanding: number;
  readonly contractedOn: Date;
  readonly dueOn: Date | null;
  /** The debt this one replaced, when it is a correction. */
  readonly correctsId: string | null;
  /** Always null and false: a voided or settled debt is not outstanding. */
  readonly voidedAt: null;
  readonly isSettled: false;
}

/**
 * What is still owed, both ways, without the repayments behind it.
 *
 * The dashboard and the evening reminder ask "who owes what, and is any of it
 * late" — one row per open debt answers that. Full repayment trails live on
 * `getDebt` / `debtHistory`.
 */
export async function listOutstandingDebts(): Promise<OutstandingDebt[]> {
  const rows = await prisma.$queryRaw<
    {
      id: string;
      type: DebtType;
      counterparty: string | null;
      driverId: string | null;
      driverName: string | null;
      driverStatus: DriverStatus | null;
      initialAmount: number;
      repaid: bigint;
      contractedOn: Date;
      dueOn: Date | null;
      correctsId: string | null;
    }[]
  >(
    Prisma.sql`
      SELECT d.id, d.type, d.counterparty, dr.id AS "driverId", dr.name AS "driverName",
             dr.status AS "driverStatus",
             d."initialAmount", live.repaid, d."contractedOn", d."dueOn", d."correctsId"
      FROM debts d
      LEFT JOIN drivers dr ON dr.id = d."driverId"
      ${liveRepayments()}
      WHERE d."voidedAt" IS NULL
        AND d."writtenOffAt" IS NULL
        AND d."initialAmount" > live.repaid
      ORDER BY d."dueOn" ASC NULLS LAST, d."contractedOn" ASC, d.id
    `,
  );
  return rows.map((row) => {
    const repaid = Number(row.repaid);
    return {
      id: row.id,
      type: row.type,
      counterparty: row.counterparty,
      driver:
        row.driverId === null || row.driverName === null || row.driverStatus === null
          ? null
          : { id: row.driverId, name: row.driverName, status: row.driverStatus },
      initialAmount: row.initialAmount,
      repaid,
      outstanding: row.initialAmount - repaid,
      contractedOn: row.contractedOn,
      dueOn: row.dueOn,
      correctsId: row.correctsId,
      voidedAt: null,
      isSettled: false,
    };
  });
}

/** An open debt with where it stands on the day it was read. */
export interface StandingDebt extends OutstandingDebt {
  readonly standing: DebtStanding;
}

/** One side of what is owed: its debts in the order they have to be paid, and its sums. */
export interface OutstandingList {
  /** Late first, then the largest balance. */
  readonly debts: readonly StandingDebt[];
  readonly total: number;
  readonly lateCount: number;
}

/** What is owed, both ways. A cash loan sits with the supplier bills: both are what the fleet still owes. */
export interface OutstandingByType {
  /** Supplier balances: what the fleet owes. */
  readonly suppliers: OutstandingList;
  /** Driver advances: what the drivers owe the fleet, cash that left the drawer. */
  readonly advances: OutstandingList;
  /** Shortfalls: takings a driver did not hand over, and still owes. */
  readonly arrears: OutstandingList;
}

function outstandingList(debts: readonly StandingDebt[]): OutstandingList {
  return {
    debts: rankByUrgency(debts),
    total: debts.reduce((sum, debt) => sum + debt.outstanding, 0),
    lateCount: debts.filter((debt) => debt.standing.overdue).length,
  };
}

/**
 * What is still owed on `today`, as two lists that are never added together:
 * a supplier balance is a liability, an advance a receivable, and one total
 * of both would read as a debt that was partly an asset.
 *
 * Each row carries its standing, and each list is ranked late first, then by
 * the largest balance — the debts screen and the dashboard read the same
 * lists, in the same order, with the same totals.
 */
export async function outstandingDebtsByType(today: BusinessDay): Promise<OutstandingByType> {
  const debts = (await listOutstandingDebts()).map((debt) => ({
    ...debt,
    standing: debtStanding(debtDue(debt), today),
  }));
  return {
    suppliers: outstandingList(debts.filter((debt) => isFleetLiability(debt.type))),
    advances: outstandingList(debts.filter((debt) => debt.type === "DRIVER_LOAN")),
    arrears: outstandingList(debts.filter((debt) => debt.type === "DRIVER_ARREARS")),
  };
}

/** What is still owed, both ways: supplier balances apart from advances. */
export interface OutstandingTotals {
  /** Supplier balances: what the fleet owes. */
  readonly supplier: number;
  /** Driver advances: what the drivers owe the fleet. */
  readonly advances: number;
}

/**
 * What is still owed, both ways, by the one rule — as the books read today,
 * or at the end of `through`: the debts contracted by then, less the live
 * repayments dated by then. Read as corrected either way: a void made since
 * takes a debt or a repayment out, as it does from every other screen. A debt
 * repaid past its amount counts nothing, never less than nothing.
 *
 * A write-off is not a correction but a later event: an advance written off
 * counts nothing from the instant it was, and still counts at the end of a
 * day before — the statement of a month the driver still owed it says so.
 */
export async function outstandingTotals(
  through: BusinessDay | null = null,
): Promise<OutstandingTotals> {
  const stillExpected =
    through === null
      ? Prisma.sql`AND d."writtenOffAt" IS NULL`
      : Prisma.sql`AND (d."writtenOffAt" IS NULL
          OR d."writtenOffAt" >= ((${through}::date + 1)::timestamp AT TIME ZONE ${(await operatingTerms()).timeZone}))`;
  const rows = await prisma.$queryRaw<{ type: DebtType; outstanding: bigint }[]>(
    Prisma.sql`
      SELECT d.type, COALESCE(SUM(GREATEST(d."initialAmount" - live.repaid, 0)), 0)::bigint AS outstanding
      FROM debts d
      ${liveRepayments(through)}
      WHERE d."voidedAt" IS NULL
        ${stillExpected}
        ${through === null ? Prisma.empty : Prisma.sql`AND d."contractedOn" <= ${through}::date`}
      GROUP BY d.type
    `,
  );
  const of = (type: DebtType) => Number(rows.find((row) => row.type === type)?.outstanding ?? 0n);
  return { supplier: of("SUPPLIER") + of("CASH_LOAN"), advances: of("DRIVER_LOAN") };
}

/**
 * What the advances written off came to, for the write-offs made from `from`
 * through `through` in the fleet's calendar — either end left open by `null`.
 *
 * A write-off moves no cash: the money left the box when the advance was
 * granted. It is still a loss, and it is the period that decided it that
 * bears it, so the operating result subtracts it on the day it was written
 * off, not on the day the advance was granted. What was written off is what
 * the balance rule says was still owed, which cannot move afterwards.
 */
export async function writtenOffAdvances(
  from: BusinessDay | null,
  through: BusinessDay | null,
): Promise<number> {
  const zone = (await operatingTerms()).timeZone;
  const startOf = (day: BusinessDay, offset: number) =>
    Prisma.sql`((${day}::date + ${offset}::int)::timestamp AT TIME ZONE ${zone})`;
  const [row] = await prisma.$queryRaw<{ total: bigint }[]>(Prisma.sql`
    SELECT COALESCE(SUM(GREATEST(d."initialAmount" - live.repaid, 0)), 0)::bigint AS total
    FROM debts d
    ${liveRepayments()}
    WHERE d."voidedAt" IS NULL
      AND d."type" = 'DRIVER_LOAN'::"DebtType"
      AND d."writtenOffAt" IS NOT NULL
      ${from === null ? Prisma.empty : Prisma.sql`AND d."writtenOffAt" >= ${startOf(from, 0)}`}
      ${through === null ? Prisma.empty : Prisma.sql`AND d."writtenOffAt" < ${startOf(through, 1)}`}
  `);
  return Number(row?.total ?? 0n);
}

/**
 * Shortfalls collected from `from` through `through`, in the fleet's calendar
 * — either end left open by `null`.
 *
 * Cash that arrived late. The day it was short stays short; the result of the
 * day it was brought back counts it, the way takings count. An advance
 * collected back is not here: that cash left when the advance was granted.
 */
export async function collectedArrears(
  from: BusinessDay | null,
  through: BusinessDay | null,
): Promise<number> {
  const [row] = await prisma.$queryRaw<{ total: bigint }[]>(Prisma.sql`
    SELECT COALESCE(SUM(r.amount), 0)::bigint AS total
    FROM repayments r
    JOIN debts d ON d.id = r."debtId"
    WHERE r."voidedAt" IS NULL
      AND d."voidedAt" IS NULL
      AND d.type = 'DRIVER_ARREARS'::"DebtType"
      ${from === null ? Prisma.empty : Prisma.sql`AND r.date >= ${from}::date`}
      ${through === null ? Prisma.empty : Prisma.sql`AND r.date <= ${through}::date`}
  `);
  return Number(row?.total ?? 0n);
}

export interface DebtHistory {
  /** Settled debts, most recently settled first. */
  readonly settled: readonly DebtRecord[];
  readonly settledCount: number;
  /** Debts voided as opened in error, most recently voided first. */
  readonly voided: readonly DebtRecord[];
  readonly voidedCount: number;
  /** Advances written off, most recently written off first. */
  readonly writtenOff: readonly DebtRecord[];
  readonly writtenOffCount: number;
}

/**
 * Debts that are no longer open, newest first, with how many there are in all.
 *
 * Kept apart from the open list, and bounded: every advance and every
 * instalment ever collected stays in this table for good, and the screen that
 * lists what is owed has no reason to load, render and hydrate a form for each
 * of them. The reader who asks for the whole history asks for a larger bound.
 */
export async function debtHistory(limit: number): Promise<DebtHistory> {
  const writtenOffWhere = { writtenOffAt: { not: null }, voidedAt: null };
  const [settledRows, voided, voidedCount, writtenOff, writtenOffCount] = await Promise.all([
    prisma.$queryRaw<(BalanceRow & { total: bigint })[]>(
      Prisma.sql`
        SELECT d.id, live.repaid, live."lastOn", COUNT(*) OVER () AS total
        FROM debts d
        ${liveRepayments()}
        WHERE d."voidedAt" IS NULL
          AND live.repaid >= d."initialAmount"
        ORDER BY live."lastOn" DESC NULLS LAST, d."contractedOn" DESC, d.id
        LIMIT ${limit}
      `,
    ),
    prisma.debt.findMany({
      where: { voidedAt: { not: null } },
      select: DEBT_SELECTION,
      orderBy: [{ voidedAt: "desc" }, { id: "asc" }],
      take: limit,
    }),
    prisma.debt.count({ where: { voidedAt: { not: null } } }),
    prisma.debt.findMany({
      where: writtenOffWhere,
      select: DEBT_SELECTION,
      orderBy: [{ writtenOffAt: "desc" }, { id: "asc" }],
      take: limit,
    }),
    prisma.debt.count({ where: writtenOffWhere }),
  ]);

  const order = new Map(settledRows.map((row, index) => [row.id, index]));
  const balances = balanceMap(settledRows);
  const settled =
    settledRows.length === 0
      ? []
      : (
          await prisma.debt.findMany({
            where: { id: { in: settledRows.map((row) => row.id) } },
            select: DEBT_SELECTION,
          })
        ).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return {
    settled: settled.map((debt) => toDebtView(debt, balances.get(debt.id))),
    settledCount: Number(settledRows[0]?.total ?? 0n),
    voided: await withBalances(voided),
    voidedCount,
    writtenOff: await withBalances(writtenOff),
    writtenOffCount,
  };
}

/** One sum a driver is still carrying: an advance, or a short day's gap. */
export interface OpenAdvance {
  readonly debtId: string;
  readonly kind: "ADVANCE" | "ARREARS";
  readonly outstanding: number;
  readonly openedOn: BusinessDay;
}

export interface DriverAdvances {
  readonly outstanding: number;
  readonly count: number;
  /** Each advance still open, oldest first: the order they are collected in. */
  readonly advances: readonly OpenAdvance[];
}

/**
 * What each driver still owes on advances, advance by advance.
 *
 * Read where the next advance is decided — a manager about to hand a driver
 * money should see, on that driver's card, what the driver has not yet
 * brought back — and where one is collected: the day's entry screen, where
 * the driver hands over the takings and a repayment with them.
 */
export async function openAdvancesByDriver(): Promise<Map<string, DriverAdvances>> {
  const rows = await prisma.$queryRaw<
    { id: string; driverId: string; type: DebtType; contractedOn: Date; outstanding: bigint }[]
  >(
    Prisma.sql`
      SELECT balances.id, balances."driverId", balances.type, balances."contractedOn", balances.outstanding
      FROM (
        SELECT d.id, d."driverId", d.type, d."contractedOn",
               (d."initialAmount" - live.repaid)::bigint AS outstanding
        FROM debts d
        ${liveRepayments()}
        WHERE d.type IN ('DRIVER_LOAN'::"DebtType", 'DRIVER_ARREARS'::"DebtType")
          AND d."voidedAt" IS NULL
          AND d."writtenOffAt" IS NULL
          AND d."driverId" IS NOT NULL
      ) balances
      WHERE balances.outstanding > 0
      ORDER BY balances."contractedOn" ASC, balances.id
    `,
  );
  const byDriver = new Map<string, OpenAdvance[]>();
  for (const row of rows) {
    const advances = byDriver.get(row.driverId) ?? [];
    advances.push({
      debtId: row.id,
      kind: row.type === "DRIVER_ARREARS" ? "ARREARS" : "ADVANCE",
      outstanding: Number(row.outstanding),
      openedOn: dateToBusinessDay(row.contractedOn),
    });
    byDriver.set(row.driverId, advances);
  }
  return new Map(
    [...byDriver].map(([driverId, advances]) => [
      driverId,
      {
        outstanding: advances.reduce((sum, advance) => sum + advance.outstanding, 0),
        count: advances.length,
        advances,
      },
    ]),
  );
}
