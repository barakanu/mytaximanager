/**
 * The window a report covers, and the one it is compared with.
 *
 * Pure calendar arithmetic over business days. The screens choose a window
 * by a named preset or by two days typed by hand (the URL half lives in the
 * web app's `lib/period.ts`); what a window is compared with is a fact about
 * the calendar, stated once here for every reader — the screens, the exports,
 * and the worker's digest the day it compares a period of its own. How far
 * back a window may reach is the activity's first day, which is stored.
 */

import { addDays, dayCount, endOfMonth, startOfMonth } from "./arithmetic";
import { type BusinessDay, toBusinessDay } from "./business-day";

/** The windows a report can be asked for by name. */
export const PERIOD_PRESETS = ["week", "month", "lastMonth", "quarter", "all"] as const;

export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** A report's window: its two ends, and how it was chosen. */
export interface PeriodWindow {
  readonly from: BusinessDay;
  readonly to: BusinessDay;
  readonly preset: PeriodPreset | "custom";
}

/**
 * The period a figure is compared with: the one just before, of the same kind.
 *
 * This week so far against the same days of last week, this month so far
 * against the same days of last month, last month against the month before,
 * any other window against as many days just before it. A month-to-date set
 * against a whole previous month would always read as a fall.
 *
 * "Since the start" has nothing before it, and has no comparison. Nor has a
 * period whose predecessor begins before the books' first day (`booksStartOn`):
 * those days hold nothing, and a new fleet's first weeks read as a rise from
 * zero on every figure.
 */
export function previousPeriod(
  period: PeriodWindow,
  booksStartOn: BusinessDay | null = null,
): { readonly from: BusinessDay; readonly to: BusinessDay } | null {
  const before = periodBefore(period);
  return before && booksStartOn !== null && before.from < booksStartOn ? null : before;
}

function periodBefore(
  period: PeriodWindow,
): { readonly from: BusinessDay; readonly to: BusinessDay } | null {
  const { from, to } = period;
  switch (period.preset) {
    case "all":
      return null;
    case "week":
      return { from: addDays(from, -7), to: addDays(to, -7) };
    case "month": {
      const previousStart = startOfMonth(addDays(from, -1));
      const sameDay = `${previousStart.slice(0, 8)}${to.slice(8)}`;
      const previousEnd = endOfMonth(previousStart);
      return {
        from: previousStart,
        to: sameDay > previousEnd ? previousEnd : toBusinessDay(sameDay),
      };
    }
    case "lastMonth": {
      const previousStart = startOfMonth(addDays(from, -1));
      return { from: previousStart, to: endOfMonth(previousStart) };
    }
    default: {
      const length = dayCount(from, to) + 1;
      return { from: addDays(from, -length), to: addDays(from, -1) };
    }
  }
}
