/**
 * The bars a trend is drawn in: which calendar unit a period is read by, and
 * the units themselves, each clipped to the period.
 *
 * A trend is read on a phone. Sixteen weeks have room for a bar and a label
 * each; the fifty-two of a year did not, so a longer period was read by month.
 * Months run out the same way — five years is sixty bars — so past two years
 * a period is read by quarter, and past six by year. One rule decides, here,
 * so the report computes only the bars the screen will draw, and the overview
 * and the performance screen cannot draw one period two ways.
 */

import {
  addDays,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from "./arithmetic";
import type { BusinessDay } from "./business-day";

/** The units a trend is read by, the finest first. */
export type TrendGranularity = "week" | "month" | "quarter" | "year";

/**
 * Most bars drawn in each unit; one more and the next unit takes over. A year
 * has no ceiling: it is the coarsest unit a fleet's books are read by.
 */
export const MOST_TREND_BARS = { week: 16, month: 24, quarter: 24 } as const;

/** One bar: a calendar unit, and the days of it that lie inside the period. */
export interface TrendBucket {
  /**
   * The first day of the unit — its Monday, the first of its month, of its
   * quarter, of its year — whether or not the period reaches back to it. It
   * names the bar.
   */
  readonly start: BusinessDay;
  /** The unit clipped to the period, so a partial one is not read as whole. */
  readonly from: BusinessDay;
  readonly to: BusinessDay;
}

const UNIT = {
  week: { startOf: startOfWeek, endOf: endOfWeek },
  month: { startOf: startOfMonth, endOf: endOfMonth },
  quarter: { startOf: startOfQuarter, endOf: endOfQuarter },
  year: { startOf: startOfYear, endOf: endOfYear },
} as const satisfies Record<
  TrendGranularity,
  { startOf: (day: BusinessDay) => BusinessDay; endOf: (day: BusinessDay) => BusinessDay }
>;

function bucketsBy(
  granularity: TrendGranularity,
  from: BusinessDay,
  to: BusinessDay,
): TrendBucket[] {
  const { startOf, endOf } = UNIT[granularity];
  const buckets: TrendBucket[] = [];
  for (let start = startOf(from); start <= to; start = addDays(endOf(start), 1)) {
    const end = endOf(start);
    buckets.push({ start, from: start < from ? from : start, to: end > to ? to : end });
  }
  return buckets;
}

/**
 * The bars of a period, in order, in the finest unit that fits: a period that
 * ends before it starts has none.
 */
export function trendBuckets(
  from: BusinessDay,
  to: BusinessDay,
): { readonly granularity: TrendGranularity; readonly buckets: readonly TrendBucket[] } {
  if (from > to) return { granularity: "week", buckets: [] };
  for (const granularity of ["week", "month", "quarter"] as const) {
    const buckets = bucketsBy(granularity, from, to);
    if (buckets.length <= MOST_TREND_BARS[granularity]) return { granularity, buckets };
  }
  return { granularity: "year", buckets: bucketsBy("year", from, to) };
}

/** Which quarter of its year a day falls in, as it is named: 1 to 4. */
export function quarterOf(day: BusinessDay): 1 | 2 | 3 | 4 {
  return (Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}
