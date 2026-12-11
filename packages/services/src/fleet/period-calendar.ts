import type { Prisma } from "@mtm/database";
import { violatesConstraint } from "@mtm/database";
import type { BusinessDay } from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { activityStartIn, assertNotBeforeActivityStart } from "../shared/activity-start";
import { assertNotInTheFuture } from "../shared/terms";

/**
 * Shared calendar and conflict checks for stand-downs and suspensions: days
 * that have happened, in order, not before the fleet's activity start. Parent
 * bounds (bought/joined, left) stay in each writer's `assertFits`.
 */

export async function assertPeriodCalendar(
  tx: Prisma.TransactionClient,
  span: { readonly startsOn: BusinessDay; readonly endsOn: BusinessDay | null },
  today: BusinessDay,
  endBeforeMessage: string,
): Promise<void> {
  assertNotInTheFuture(span.startsOn, today, "startsOn");
  if (span.endsOn) assertNotInTheFuture(span.endsOn, today, "endsOn");
  assertNotBeforeActivityStart(span.startsOn, await activityStartIn(tx), "startsOn");
  if (span.endsOn && span.endsOn < span.startsOn) {
    throw invalidInput("validation.endBeforeStart", endBeforeMessage, { field: "endsOn" });
  }
}

/** Rethrows a failed write, with the database's overlap refusal said as such. */
export function rethrowPeriodOverlap(
  error: unknown,
  constraint: string,
  messageKey: "standDown.overlap" | "suspension.overlap",
  message: string,
): never {
  if (violatesConstraint(error, constraint)) {
    throw conflict(messageKey, message);
  }
  throw error;
}

/** A voided period never happened: only a revert changes it afterwards. */
export function assertPeriodLive(
  row: { readonly voidedAt: Date | null },
  messageKey: "standDown.voided" | "suspension.voided",
  message: string,
): void {
  if (row.voidedAt) throw conflict(messageKey, message);
}
