import { OPERATION, addDays, isWorkingDay, todayIn } from "@mtm/domain";

/**
 * The fleet's calendar, never the runner's.
 *
 * A business day is a date in `OPERATION.timeZone`, and a specification that
 * asked `new Date()` for it agreed with the application only while the two
 * calendars happened to be on the same date. They part for an hour before
 * midnight UTC, and a suite that runs through that hour fails on dates it
 * computed itself — which is what happened, deterministically, to every retry.
 */

/** A business day `offset` days from the fleet's today. */
export function businessDay(offset = 0): string {
  return addDays(todayIn(OPERATION, new Date()), offset);
}

/**
 * The last working day before today, where the fleet is: a day that is over,
 * so a full day's takings are actually due, and inside the quarter the report
 * screens open on.
 *
 * Not always inside the month a list opens on: on the first of the month it
 * is the last day of the month before. A spec that reads a list for it names
 * the day rather than relying on the list's own window.
 */
export function lastWorkingDay(): string {
  let day = addDays(todayIn(OPERATION, new Date()), -1);
  while (!isWorkingDay(day, OPERATION.workingDays)) day = addDays(day, -1);
  return day;
}
