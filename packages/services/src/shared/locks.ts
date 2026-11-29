import { Prisma } from "@mtm/database";

/**
 * Row locks for the checks a write makes before it writes.
 *
 * Under Read Committed, "is it already voided?" and "how much is still owed?"
 * are answered from a snapshot another transaction can be about to change. Two
 * voids of one expense would both see it live and both reverse it; a void of a
 * debt racing a repayment could leave a cancelled advance with a live
 * collection. Taking the row first makes the second caller wait, then read the
 * answer the first one wrote.
 *
 * `FOR NO KEY UPDATE`, not `FOR UPDATE`: nothing here changes a row's id, and
 * the stronger lock also waits for every `FOR KEY SHARE` — the lock a foreign
 * key check takes on the row it points at. Under `FOR UPDATE`, an edit of a
 * motorcycle held up every ledger line, attachment and audit event naming it,
 * and a password change every row its account wrote. A writer that must wait
 * for another says so by locking the row itself, as every one here does.
 *
 * One order, whoever takes more than one: a motorcycle, then a driver, then
 * an assignment. A driver who leaves closes their rides (driver, then its
 * assignments), so a ride that is ended or restored holds its motorcycle and
 * its driver before its own row, or the two would wait on each other. A day's
 * takings come after the motorcycle: voiding them holds the motorcycle, then
 * the revenue, then the expense paid from them. A debt comes after all of
 * them: takings that collect an advance hold their motorcycle, then the
 * advance, and nothing holds a debt and then asks for a motorcycle or a driver.
 */

/** The tables a service takes a row of, by name. */
type LockableTable =
  | "motorcycles"
  | "drivers"
  | "assignments"
  | "motorcycle_papers"
  | "driver_papers"
  | "tasks"
  | "log_entries"
  | "motorcycle_stand_downs"
  | "motorcycle_terms"
  | "driver_suspensions"
  | "working_weeks"
  | "revenues"
  | "expenses"
  | "debts";

export async function lockRow(
  tx: Prisma.TransactionClient,
  table: LockableTable,
  id: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
}

/**
 * Holds a row still without excluding other readers.
 *
 * Takings for a motorcycle are judged against its service dates and its
 * target. Two entries for the same motorcycle may be judged at once; an edit
 * of those dates may not slip between a judgement and the write it permits.
 * The edit takes the row (`lockRow`), so it waits for every entry holding it
 * here, and every entry arriving after it reads the dates it wrote.
 */
export async function shareLockRow(
  tx: Prisma.TransactionClient,
  table: LockableTable,
  id: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id}::uuid FOR SHARE`;
}

// `BigInt(…)` rather than a `…n` literal, for the reason given beside the
// closing's key (`ledger/closing.ts`).
/** Key of the advisory lock held on the accounts' balances: "mtmbal". */
const BALANCES_LOCK_KEY = BigInt("0x6d746d62616c");

/**
 * Holds the accounts' balances still for a count.
 *
 * A count compares the drawer with the sum of an account. Under Read
 * Committed that sum can move between the read and the adjustment that
 * follows it, and the gap would be about a balance nobody counted. A count
 * takes this lock alone, before it reads and before any row it locks; every
 * posting takes it shared (`shareLockBalances`). A count therefore waits for
 * the postings in flight, the postings that follow wait for the count, and a
 * second count waits for the first. Transaction-scoped, so it ends with the
 * write.
 *
 * One lock for both accounts, not one each. A writer that posts twice — a
 * correction that moves a cost from the maintenance fund to cash reverses on
 * one account, then posts on the other — would hold the accounts in the order
 * it happened to post, and two of them the other way round would wait on each
 * other until the database gave one up.
 */
export async function lockBalances(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(${BALANCES_LOCK_KEY})`);
}

/**
 * What every posting holds: the balances, shared.
 *
 * Postings do not wait on each other — a line added to an account takes
 * nothing from the line beside it — so they are no slower, and no more likely
 * to wait in a circle, than before a count existed. Only a count, which holds
 * the lock alone (`lockBalances`), makes them wait.
 */
export async function shareLockBalances(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock_shared(${BALANCES_LOCK_KEY})`);
}

/** Namespace of the advisory locks held on a transfer or adjustment: "mtmg". */
const LEDGER_GROUP_LOCK_CLASS = 0x6d746d67;

/**
 * Serialises the voids of one transfer or adjustment.
 *
 * An advisory lock on the group rather than a row lock on its legs: `FOR
 * UPDATE` needs the UPDATE privilege, and the application role has none on an
 * append-only ledger. Every void of a group takes this before reading its
 * legs, which is all the row lock was for.
 */
export async function lockLedgerGroup(
  tx: Prisma.TransactionClient,
  groupId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT 1 FROM pg_advisory_xact_lock(${LEDGER_GROUP_LOCK_CLASS}::int, hashtext(${groupId}))
  `;
}
