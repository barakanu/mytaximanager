import { type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, dateToBusinessDay } from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import { requireCurrentFleetId } from "./require-fleet";

/**
 * The business's first day (`operations.activityStartsOn`), as the writers
 * judge a date against it. It is stored with the terms and cached with them
 * (`activityStart()` in `terms.ts`, which Settings writes through); what is
 * here needs no cache: the reading a transaction makes, the earliest fact it
 * may not pass, and the refusals.
 */

/**
 * The first day as a transaction reads it, on its own connection: a writer
 * that judges a date behind a row lock asks here rather than through the
 * cache, which could wait on a second connection while the lock is held.
 */
export async function activityStartIn(
  tx: Pick<Prisma.TransactionClient, "operation">,
  fleetId: string = requireCurrentFleetId(),
): Promise<BusinessDay> {
  const row = await tx.operation.findUniqueOrThrow({
    where: { fleetId },
    select: { activityStartsOn: true },
  });
  return dateToBusinessDay(row.activityStartsOn);
}

/**
 * The earliest day a fact of the business is dated, or null on empty books:
 * the latest the activity may start. Scoped to one fleet: the SQL function
 * takes that id since the books hold many.
 */
export async function earliestRecordedFact(
  client: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma,
  fleetId: string = requireCurrentFleetId(),
): Promise<BusinessDay | null> {
  const [row] = await client.$queryRaw<
    { earliest: Date | null }[]
  >`SELECT earliest_recorded_fact(${fleetId}::uuid) AS earliest`;
  return row?.earliest ? dateToBusinessDay(row.earliest) : null;
}

/** The refusal of a first day after a recorded fact, naming the fact's day. */
export function startAfterAFact(earliest: BusinessDay) {
  return invalidInput(
    "validation.activityStartAfterAFact",
    `A fact is dated ${earliest}: the activity cannot start after it`,
    { field: "activityStartsOn", day: earliest },
  );
}

/**
 * Refuses a fact dated before the business began, against the first day the
 * caller read (`activityStart()`).
 *
 * Asked of the days of money and of work — a day's takings, an expense, a
 * period declared, a logbook entry — never of a plan (a task's due day, a
 * debt's due date, a paper's dates) nor of the fleet's history: the day a
 * motorcycle was bought or put on the road, a driver joined or took a
 * motorcycle may precede the books. A first day typed wrong is corrected in
 * Settings, which the refusal names by its day.
 */
export function assertNotBeforeActivityStart(
  day: BusinessDay,
  start: BusinessDay,
  field?: string,
): void {
  if (day < start) throw beforeActivityStart(day, start, field);
}

/**
 * The refusal of a day before the first one, naming the first day: what the
 * services say, and what a fact the database refused for it is answered with
 * (`describeFailure`), which knows the first day and not the fact's day.
 */
export function beforeActivityStart(day: string | null, start: string, field?: string) {
  return invalidInput(
    "validation.beforeActivityStart",
    `${day ?? "A fact"} is before the activity's first day (${start})`,
    { day: start, ...(field ? { field } : {}) },
  );
}
