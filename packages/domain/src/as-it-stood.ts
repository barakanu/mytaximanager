/**
 * How a record stood at the end of a day.
 *
 * A figure "as of" a day is the one a reader would have seen that evening,
 * whenever they ask. Two instants on the record decide it, each read on the
 * fleet's calendar: when it was written, and when — if ever — it was voided.
 * A record written after the day did not exist then, whatever day it carries;
 * a record voided after the day still stood then.
 *
 * Both halves are needed. Without the first, takings voided in October and
 * typed again with their June date count twice in a June figure. Without the
 * second, the October correction moves a figure already shared for June.
 *
 * The reports ask the same question in SQL, where the rows are summed; that
 * twin (`asItStood` in the services) is proven against this function over the
 * export's fixture, so the two cannot drift apart.
 */

import { type BusinessDay, businessDayOf } from "./calendar/business-day";

/** The two instants that decide how a record stood. */
export interface Recorded {
  readonly createdAt: Date;
  /** `null` while the record stands. */
  readonly voidedAt: Date | null;
}

/** Had this instant come by the end of `day`, in the fleet's calendar? `null` never has. */
export function happenedBy(instant: Date | null, day: BusinessDay, timeZone: string): boolean {
  return instant !== null && businessDayOf(instant, timeZone) <= day;
}

/** Did the record stand at the end of `day`: written by then, and not voided by then? */
export function stoodAtEndOf(record: Recorded, day: BusinessDay, timeZone: string): boolean {
  return happenedBy(record.createdAt, day, timeZone) && !happenedBy(record.voidedAt, day, timeZone);
}
