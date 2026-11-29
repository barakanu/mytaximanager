import { type Prisma, prisma } from "@mtm/database";
import { type Account, type BusinessDay, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { conflict } from "@mtm/domain/errors";
import { lockBalances } from "../shared/locks";

/**
 * The books a count is judged against, and the books a later count stands
 * on: the two readings every count write makes (`cash-counts.ts`).
 */

/**
 * What the books now say the account held at the end of `day`, as a count of
 * it is judged: the lines about the days through that one that still stand.
 *
 * Not the balance reported for that day, which is the sum of what was posted
 * through it. A line is posted where the closing and the day of a correction
 * put it — a movement about a closed day on the first open one, the reversal
 * of a voided record on the day it was voided — and a count's gap is posted
 * beside them. Judged on the posting date, the count would take what those
 * lines already say for a gap, and post it a second time. So a line counts by
 * the day it is about, and a line taken back does not count at all, nor the
 * reversal that took it back: a count voided since leaves no gap behind, a
 * cost corrected since is its successor, and what is left is what the drawer
 * should have held.
 */
export async function balanceThrough(
  client: Prisma.TransactionClient,
  account: Account,
  day: BusinessDay,
): Promise<number> {
  const through = businessDayToDate(day);
  const standing = await client.ledgerEntry.aggregate({
    where: {
      account,
      reversesId: null,
      reversedBy: null,
      OR: [{ occurredOn: { lte: through } }, { occurredOn: null, date: { lte: through } }],
    },
    _sum: { amount: true },
  });
  return standing._sum.amount ?? 0;
}

/**
 * What the books say `account` held at the end of `day`, as a count of it
 * would be judged now: the figure the form shows beside the one being typed.
 * The count reads it again, behind its lock, when it is recorded.
 */
export async function bookBalanceThrough(account: Account, day: BusinessDay): Promise<number> {
  return balanceThrough(prisma, account, day);
}

/** One account at the end of one day: what a count is about. */
interface CountedDay {
  readonly account: Account;
  readonly date: BusinessDay;
}

/**
 * Runs a count write, and refuses it when it moved the books under a later
 * count of the same account.
 *
 * A live count says what the account held at the end of its day, and that
 * the books were brought to it. A gap posted about an earlier day, or taken
 * back from one, moves the books through the later day as well: that count
 * would go on saying the drawer matched books that no longer say what it was
 * compared with, and it has no reason to give for the gap it would now owe.
 * So the write is refused and names the later count — void it, write this
 * one, count again. A write that leaves the books through the later day
 * where they were moved nothing under it and passes: a count that matches, a
 * reason reworded, a void of a count that posted no gap.
 *
 * What the later count stands on is read before anything is written and
 * again after, behind the balances lock: the rule is on what the write did.
 * The first live count after each day touched is enough, since every count
 * after it sees the same lines about that day. `replaces` is the count the
 * write voids, which is not a later count of itself.
 */
export async function underLaterCounts<T>(
  tx: Prisma.TransactionClient,
  touched: { readonly writes?: CountedDay; readonly replaces?: string | null },
  write: () => Promise<T>,
): Promise<T> {
  await lockBalances(tx);
  const replaces = touched.replaces ?? null;
  const replaced = replaces
    ? await tx.cashCount.findUnique({
        where: { id: replaces },
        select: { account: true, date: true },
      })
    : null;
  const days = new Map<string, CountedDay>();
  for (const { account, date } of [
    ...(touched.writes ? [touched.writes] : []),
    ...(replaced ? [{ account: replaced.account, date: dateToBusinessDay(replaced.date) }] : []),
  ]) {
    days.set(`${account} ${date}`, { account, date });
  }

  const standing: { readonly later: CountedDay; readonly books: number }[] = [];
  for (const { account, date } of days.values()) {
    const next = await tx.cashCount.findFirst({
      where: {
        account,
        voidedAt: null,
        date: { gt: businessDayToDate(date) },
        ...(replaces ? { id: { not: replaces } } : {}),
      },
      orderBy: { date: "asc" },
      select: { date: true },
    });
    if (!next) continue;
    const later = { account, date: dateToBusinessDay(next.date) };
    standing.push({ later, books: await balanceThrough(tx, account, later.date) });
  }

  const result = await write();
  for (const { later, books } of standing) {
    if ((await balanceThrough(tx, later.account, later.date)) !== books) {
      throw conflict(
        "cashCount.countedSince",
        `This write moves the books under the count of ${later.date}`,
        { day: later.date },
      );
    }
  }
  return result;
}
