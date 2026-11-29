import {
  PERIOD_PRESETS,
  addDays,
  daysBetween,
  endOfMonth,
  startOfMonth,
  startOfWeek,
  toBusinessDay,
  type BusinessDay,
  type PeriodPreset,
  type PeriodWindow,
} from "@mtm/domain";
import { firstParam, type SearchValue } from "./search-params";

/**
 * The period a report covers.
 *
 * Every management screen used to answer for a window chosen in its own source
 * file, which meant the dashboard and the performance screen could quietly be
 * talking about different months. The window is now in the URL: shareable,
 * bookmarkable, and the same everywhere.
 *
 * Resolution never fails. A malformed or reversed range falls back to the
 * default rather than showing an error page, because a reader who mistyped a
 * date wants figures, not a lecture.
 *
 * Every period lies between the activity's first day and today. "Since the
 * start" starts on that first day, however long ago: a long period is drawn
 * a bar per month, per quarter or per year rather than cut short (the
 * domain's `trendBuckets`), and the services that read it walk it once.
 */

export interface Period extends PeriodWindow {
  /**
   * True when dates were asked for and could not be used — one missing, the
   * end before the start, the start after today — so the screen answers for
   * the preset instead. Said, rather than silently: a reader who typed a
   * range and got last month's figures believes their dates applied.
   */
  readonly ignored?: boolean;
}

/**
 * The "quarter" preset: twelve weeks, long enough to show a trend and short
 * enough to read on a phone. Its label names the count from here.
 */
export const QUARTER_WEEKS = 12;

/** The days before today the preset starts on: twelve weeks, today included. */
const QUARTER_DAYS = QUARTER_WEEKS * 7 - 1;

export interface PeriodParams {
  readonly period?: SearchValue;
  readonly from?: SearchValue;
  readonly to?: SearchValue;
}

function parseDay(value: string | undefined): BusinessDay | null {
  if (!value) return null;
  try {
    return toBusinessDay(value);
  } catch {
    return null;
  }
}

function isPreset(value: string | undefined): value is PeriodPreset {
  return value !== undefined && (PERIOD_PRESETS as readonly string[]).includes(value);
}

/** Inclusive day count between two business days; zero when they are reversed. */
export function inclusiveDaySpan(from: BusinessDay, to: BusinessDay): number {
  return daysBetween(from, to).length;
}

/**
 * A range moved to start no earlier than the activity's first day. One that
 * ends before it is left as it is: it holds nothing, and says so.
 */
function fromTheStart(
  range: { from: BusinessDay; to: BusinessDay },
  start: BusinessDay,
): { from: BusinessDay; to: BusinessDay } {
  return range.from < start && range.to >= start ? { from: start, to: range.to } : range;
}

export function presetRange(
  preset: PeriodPreset,
  today: BusinessDay,
  start: BusinessDay,
): { from: BusinessDay; to: BusinessDay } {
  return fromTheStart(presetBounds(preset, today, start), start);
}

function presetBounds(
  preset: PeriodPreset,
  today: BusinessDay,
  start: BusinessDay,
): { from: BusinessDay; to: BusinessDay } {
  switch (preset) {
    case "week":
      return { from: startOfWeek(today), to: today };
    case "month":
      return { from: startOfMonth(today), to: today };
    case "lastMonth": {
      const lastDay = addDays(startOfMonth(today), -1);
      return { from: startOfMonth(lastDay), to: lastDay };
    }
    case "quarter":
      return { from: addDays(today, -QUARTER_DAYS), to: today };
    case "all":
      return { from: start, to: today };
  }
}

export function resolvePeriod(
  params: PeriodParams,
  today: BusinessDay,
  start: BusinessDay,
  fallback: PeriodPreset = "month",
): Period {
  const from = parseDay(firstParam(params.from));
  const to = parseDay(firstParam(params.to));

  // An explicit range wins over a preset, and is clamped so no screen is ever
  // asked to report on days the fleet has not reached, nor on days before it
  // began. A range that starts after today has nothing in it to report;
  // clamping only its end would turn it inside out.
  if (from && to && from <= to && from <= today) {
    const boundedTo = to > today ? today : to;
    return { ...fromTheStart({ from, to: boundedTo }, start), preset: "custom" };
  }
  const askedForDates =
    firstParam(params.from) !== undefined || firstParam(params.to) !== undefined;

  const preset = isPreset(firstParam(params.period))
    ? (firstParam(params.period) as PeriodPreset)
    : fallback;
  return {
    ...presetRange(preset, today, start),
    preset,
    ...(askedForDates ? { ignored: true } : {}),
  };
}

/**
 * The period as search parameters, the way `resolvePeriod` reads it back.
 *
 * A preset by name, a custom range by its ends, and never both: an explicit
 * range wins over a preset above, so a URL carrying the two would answer for
 * the range whatever the preset said.
 */
export function periodQuery(period: Period): Record<string, string> {
  if (period.preset === "custom") return { from: period.from, to: period.to };
  return { period: period.preset };
}

/**
 * A calendar month as the period of a report screen: the preset when the
 * month is this one or the one before, its days otherwise — as far as today.
 * The statement's links to the overview and the expenses carry it, so the
 * screen opened answers for the month the statement shows.
 */
export function monthQuery(month: BusinessDay, today: BusinessDay): Record<string, string> {
  const first = startOfMonth(month);
  if (first === startOfMonth(today)) return { period: "month" };
  if (first === startOfMonth(addDays(startOfMonth(today), -1))) return { period: "lastMonth" };
  const last = endOfMonth(first);
  return { from: first, to: last < today ? last : today };
}

/**
 * How the comparison with `previousPeriod` is worded on screen.
 *
 * Full key paths, as literals, so the catalogue report can see that each of
 * them is rendered. `window` takes a `days` argument: "the 84 days before" is
 * the only honest name for the period before a custom range or a quarter.
 * `null` where `previousPeriod` is: since the start has nothing before it.
 */
export const COMPARED_WITH_KEYS = {
  week: "dashboard.comparedWithWeek",
  month: "dashboard.comparedWithMonth",
  lastMonth: "dashboard.comparedWithLastMonth",
  window: "dashboard.comparedWithWindow",
} as const;

export type ComparedWithKey = (typeof COMPARED_WITH_KEYS)[keyof typeof COMPARED_WITH_KEYS];

/** Footnote under a tally's change column: what the comparison is set against. */
export function comparedWithKey(period: Period): ComparedWithKey | null {
  switch (period.preset) {
    case "all":
      return null;
    case "week":
      return COMPARED_WITH_KEYS.week;
    case "month":
      return COMPARED_WITH_KEYS.month;
    case "lastMonth":
      return COMPARED_WITH_KEYS.lastMonth;
    default:
      return COMPARED_WITH_KEYS.window;
  }
}
