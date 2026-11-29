/**
 * How much of the fleet's record is actually there, day by day.
 *
 * The fleet's figures are only as good as the days that were entered, and a day
 * nobody entered looks exactly like a day nobody worked once it is a week old.
 */

import { daysBetween } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import { type Calendar, expectationOf } from "./expectation";
import type { MotorcycleForPerformance, RevenueForPerformance } from "./performance";

/**
 * For one day, how many motorcycles owed an entry (`DUE`) and how many of them
 * have something recorded — which is what turns "the numbers look low" into
 * "Friday and Monday were never entered". A motorcycle at the garage, with
 * nobody on duty, or on the driver's day owes no entry and is not counted.
 */
export interface DayCoverage {
  readonly day: BusinessDay;
  readonly operable: number;
  readonly recorded: number;
  readonly missing: number;
}

/**
 * How far a day's takings are entered, in one word: `FUTURE` for a day after
 * the fleet's today (nothing can be recorded on it yet), `EMPTY` for a day
 * with nothing recorded or nothing that owed an entry, `PARTIAL` for some of
 * the fleet, `COMPLETE` for all of it.
 */
export type CoverageState = "FUTURE" | "EMPTY" | "PARTIAL" | "COMPLETE";

export function coverageState(
  day: BusinessDay,
  today: BusinessDay,
  recorded: number,
  expected: number,
): CoverageState {
  if (day > today) return "FUTURE";
  if (expected === 0 || recorded === 0) return "EMPTY";
  return recorded >= expected ? "COMPLETE" : "PARTIAL";
}

/** Coverage of every day in the range that owed an entry, oldest first. */
export function coverageByDay(
  motorcycles: readonly Pick<MotorcycleForPerformance, "id">[],
  revenues: readonly Pick<RevenueForPerformance, "motorcycleId" | "day">[],
  from: BusinessDay,
  to: BusinessDay,
  calendar: Calendar,
): DayCoverage[] {
  const recordedByDay = new Map<BusinessDay, Set<string>>();
  for (const revenue of revenues) {
    let bucket = recordedByDay.get(revenue.day);
    if (!bucket) {
      bucket = new Set();
      recordedByDay.set(revenue.day, bucket);
    }
    bucket.add(revenue.motorcycleId);
  }

  const coverage: DayCoverage[] = [];
  for (const day of daysBetween(from, to)) {
    const operableFleet = motorcycles.filter(
      (motorcycle) => expectationOf(calendar, motorcycle.id, day).kind === "DUE",
    );
    if (operableFleet.length === 0) continue;

    const recordedFleet = recordedByDay.get(day);
    const recorded = recordedFleet
      ? operableFleet.filter((motorcycle) => recordedFleet.has(motorcycle.id)).length
      : 0;

    coverage.push({
      day,
      operable: operableFleet.length,
      recorded,
      missing: operableFleet.length - recorded,
    });
  }
  return coverage;
}
