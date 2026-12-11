import { type BusinessDay, type TrendGranularity, quarterOf } from "@mtm/domain";
import type { DateTimeFormatName } from "@mtm/platform/i18n";

/** One bar of a trend: the unit it stands for, its label, what came in and the target. */
export interface TrendPoint {
  /** The first day of the bar's week, month, quarter or year. */
  readonly start: BusinessDay;
  readonly label: string;
  readonly actual: number;
  readonly target: number;
}

/** A report's trend as the services compute it: the unit, and a figure per unit. */
interface TrendSource {
  readonly granularity: TrendGranularity;
  readonly points: readonly {
    readonly start: BusinessDay;
    readonly actual: number;
    readonly target: number;
  }[];
}

/**
 * The bars a trend chart draws for a report, each labelled the way a reader
 * names it. Which unit a period is read by is the domain's to say
 * (`trendBuckets`): the report arrives already cut, and this only names.
 */
export function trendPoints(trend: TrendSource, label: TrendLabeller): TrendPoint[] {
  return trend.points.map((point) => ({
    start: point.start,
    label: label(point.start, trend.granularity),
    actual: point.actual,
    target: point.target,
  }));
}

/**
 * A chart with nothing in it: no bar, or bars that would all be zero against
 * a target that is zero too — a fleet not yet in service, a period before the
 * books began. Drawn, that is three gridlines labelled from a floor of one over
 * an empty plot; said, it is one sentence. Bars of zero under a target that is
 * not zero are a chart: nothing was collected of what was due.
 */
export function isTrendEmpty(points: readonly Pick<TrendPoint, "actual" | "target">[]): boolean {
  return points.every((point) => point.actual === 0 && point.target === 0);
}

/**
 * The date format a bar is labelled with, for the units a date format can
 * name: "8 sept." for the week starting that Monday, "sept. 26" for a month,
 * "2026" for a year.
 *
 * Names from the shared table rather than option objects of its own: the
 * mapping worth keeping here is granularity to format, and it belongs beside
 * the type that keys it. How each of those formats is written is a question
 * the whole product answers in one place. A quarter is not in it: no date
 * format names one, so its label is a message (`performance.quarterLabel`).
 */
export const TREND_LABEL_FORMAT = {
  week: "dayShort",
  month: "monthShort",
  year: "year",
} as const satisfies Record<Exclude<TrendGranularity, "quarter">, DateTimeFormatName>;

/** Names a bar from the first day of its unit. */
type TrendLabeller = (start: BusinessDay, granularity: TrendGranularity) => string;

/** The translator a quarter's label needs: its number, and its year as written. */
type QuarterTranslator = (
  key: "performance.quarterLabel",
  values: { quarter: number; year: string },
) => string;

/**
 * The labeller a page hands to `trendPoints`: a date format for a week, a
 * month and a year, the catalogue's "T3 2026" for a quarter.
 *
 * `formatDay` is the page's reading of a business day through one of the
 * formats above. The year goes into the message as text: it names a year, it
 * does not count anything, and a number would be written "2 026".
 */
export function trendLabeller(
  formatDay: (
    day: BusinessDay,
    name: (typeof TREND_LABEL_FORMAT)[keyof typeof TREND_LABEL_FORMAT],
  ) => string,
  t: QuarterTranslator,
): TrendLabeller {
  return (start, granularity) =>
    granularity === "quarter"
      ? t("performance.quarterLabel", {
          quarter: quarterOf(start),
          year: formatDay(start, TREND_LABEL_FORMAT.year),
        })
      : formatDay(start, TREND_LABEL_FORMAT[granularity]);
}

/**
 * How each unit is worded: the chart's title, and the heading of the column
 * that names the bars in the table a screen reader is given.
 *
 * Full key paths, as literals, so the catalogue report can see that each of
 * them is rendered.
 */
export const TREND_WORDING = {
  week: { title: "performance.weeklyTrend", column: "performance.weekColumn" },
  month: { title: "performance.monthlyTrend", column: "performance.monthColumn" },
  quarter: { title: "performance.quarterlyTrend", column: "performance.quarterColumn" },
  year: { title: "performance.yearlyTrend", column: "performance.yearColumn" },
} as const satisfies Record<TrendGranularity, { title: string; column: string }>;
