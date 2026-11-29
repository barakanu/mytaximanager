/**
 * Which motorcycles make up the fleet on a day, decided by their dates and
 * nothing else — never by the status column, which says what a motorcycle is
 * doing, not whether it is still the fleet's.
 *
 * Two questions, each answered once, and they differ on one day only: the day
 * a motorcycle leaves.
 *
 * - `isInService`: could it work that day, and are takings due from it? Its
 *   last day is included — it may well have worked the morning it was sold —
 *   so the entry screen, the evening reminder and the reports ask for that
 *   day's takings.
 * - `isOwnedOn`: is it still part of the fleet at the end of that day? Its
 *   last day is not: a motorcycle that leaves has become the cash its sale
 *   brought in, dated that very day, and counted as fleet too it would be
 *   counted twice. The capital screen, the month statement and the dashboard's
 *   fleet size all read this one, so none of them can show a motorcycle the
 *   others have let go.
 *
 * A third, `isArchivedOn`, is the fleet list's: whether a motorcycle is
 * history, which waits for a sold one's price to be recorded.
 */

import type { BusinessDay } from "./calendar/business-day";
import { MotorcycleStatus } from "./enums";

/** The dates a motorcycle was part of the working fleet. */
export interface ServiceWindow {
  /** `null` when the motorcycle has never entered service. */
  readonly enteredServiceOn: BusinessDay | null;
  /** `null` while the motorcycle is still in the fleet. */
  readonly leftServiceOn: BusinessDay | null;
}

/**
 * Was the motorcycle on the road that day, whatever the weekday?
 *
 * Takings on a day outside the window are takings from a motorcycle that was
 * not yet on the road or had already gone: either the entry or the dates are
 * wrong, and every report would disagree with the cash box until one is fixed.
 */
export function isInService(window: ServiceWindow, day: BusinessDay): boolean {
  if (window.enteredServiceOn === null) return false;
  if (day < window.enteredServiceOn) return false;
  if (window.leftServiceOn !== null && day > window.leftServiceOn) return false;
  return true;
}

/** The dates that decide whether a motorcycle is the fleet's. */
export interface Holding {
  readonly acquiredOn: BusinessDay;
  /** `null` while the motorcycle is still in the fleet. */
  readonly leftServiceOn: BusinessDay | null;
}

/**
 * Is the motorcycle part of the fleet at the end of that day?
 *
 * Bought by then, and not gone by then: the day it leaves, it is no longer the
 * fleet's by nightfall (see the module's header for why that day differs from
 * `isInService`).
 */
export function isOwnedOn(motorcycle: Holding, day: BusinessDay): boolean {
  if (day < motorcycle.acquiredOn) return false;
  return motorcycle.leftServiceOn === null || motorcycle.leftServiceOn > day;
}

/** What deciding whether a motorcycle is history needs to know about it. */
export interface Retirement {
  readonly status: MotorcycleStatus;
  /** `null` while the motorcycle is still in the fleet. */
  readonly leftServiceOn: BusinessDay | null;
  /** Whether a sale that stands (not voided) is recorded for it. */
  readonly hasLiveSale: boolean;
}

/**
 * Has the motorcycle become history on that day — folded into the fleet's
 * archive rather than listed with the working fleet?
 *
 * Gone by the dates (it left before that day), with one exception that is
 * about the books rather than the road: a motorcycle marked sold stays in
 * view until the price it fetched is recorded, since recording that price is
 * the one thing left to do with it. Once the sale stands, it is history.
 */
export function isArchivedOn(motorcycle: Retirement, day: BusinessDay): boolean {
  if (motorcycle.status === MotorcycleStatus.SOLD) return motorcycle.hasLiveSale;
  return motorcycle.leftServiceOn !== null && motorcycle.leftServiceOn < day;
}
