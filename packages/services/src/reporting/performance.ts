import {
  type BusinessDay,
  type Calendar,
  type CoverageState,
  type DayCoverage,
  DayKind,
  type MotorcycleForPerformance,
  type Performance,
  type TrendGranularity,
  computePerformance,
  coverageByDay,
  coverageState,
  daysBetween,
  dayKindOn,
  endOfWeek,
  expectationOf,
  indexRevenues,
  performanceByMotorcycle,
  startOfWeek,
  trendBuckets,
} from "@mtm/domain";
import { revenuesForPerformance } from "../documents/revenues";
import { fleetCalendar } from "../fleet/calendar";
import {
  type MotorcycleChoice,
  type MotorcycleFacts,
  motorcyclesForFigures,
} from "../fleet/motorcycles";

/**
 * What the fleet brought in against what was asked of it: the figures the
 * performance page, the dashboard, the week, the month and the Today screen
 * read, computed from the takings by the domain's `computePerformance`.
 *
 * Everything here is derived. Nothing is stored as a summary, so a report can
 * never quietly disagree with the entries behind it — the cost is a few more
 * queries, which is the right trade for numbers people make decisions on.
 * What each motorcycle owed each day is the one rule's (`expectationOf`),
 * over the periods of the range read once (`fleetCalendar`). Figures only:
 * the rows behind them are `takingsDetail`'s, read by the two screens that
 * show them.
 */

function toPerformanceView(motorcycle: MotorcycleFacts): MotorcycleForPerformance {
  return { id: motorcycle.id, number: motorcycle.number };
}

export interface PerformanceReport {
  readonly overall: Performance;
  readonly perMotorcycle: {
    readonly motorcycle: MotorcycleForPerformance;
    readonly make: string;
    readonly performance: Performance;
  }[];
  /**
   * The same figures along the period, in the unit it is read by: by week
   * while the weeks fit a phone, then by month, by quarter and by year
   * (`trendBuckets`). Each point is named by the first day of its unit and
   * counts only the days of it inside the period, so the points add up to
   * `overall`.
   */
  readonly trend: {
    readonly granularity: TrendGranularity;
    readonly points: readonly {
      readonly start: BusinessDay;
      readonly actual: number;
      readonly target: number;
    }[];
  };
}

export async function performanceReport(
  from: BusinessDay,
  to: BusinessDay,
): Promise<PerformanceReport> {
  return (await performanceWithCalendar(from, to)).report;
}

/**
 * The report, and the calendar it was computed over, for a screen that reads
 * the same periods day by day (the week's grid) without reading them twice.
 */
export async function performanceWithCalendar(
  from: BusinessDay,
  to: BusinessDay,
): Promise<{ readonly report: PerformanceReport; readonly calendar: Calendar }> {
  const [rows, revenues, calendar] = await Promise.all([
    motorcyclesForFigures(),
    revenuesForPerformance(from, to),
    fleetCalendar(from, to),
  ]);
  const motorcycles = rows.map(toPerformanceView);
  const makeById = new Map(rows.map((row) => [row.id, row.make]));

  // Indexed once for the whole range, then read over every bar and every
  // motorcycle.
  const index = indexRevenues(revenues);
  const { granularity, buckets } = trendBuckets(from, to);
  const points = buckets.map((bucket) => {
    const slice = computePerformance(motorcycles, index, bucket.from, bucket.to, calendar);
    return { start: bucket.start, actual: slice.actual, target: slice.adjustedTarget };
  });

  return {
    calendar,
    report: {
      overall: computePerformance(motorcycles, index, from, to, calendar),
      perMotorcycle: performanceByMotorcycle(motorcycles, index, from, to, calendar).map(
        (entry) => ({
          ...entry,
          make: makeById.get(entry.motorcycle.id) ?? "",
        }),
      ),
      trend: { granularity, points },
    },
  };
}

/**
 * The motorcycles whose takings were due on a day and have none recorded:
 * whom the evening reminder names. Due is the one rule's (`expectationOf`):
 * a motorcycle at the garage, with nobody on duty, or on the driver's day is
 * owed no entry and is not named.
 */
export async function motorcyclesMissingRevenue(day: BusinessDay): Promise<MotorcycleChoice[]> {
  const [rows, recorded, calendar] = await Promise.all([
    motorcyclesForFigures(),
    revenuesForPerformance(day, day),
    fleetCalendar(day, day),
  ]);
  const withTakings = new Set(recorded.map((revenue) => revenue.motorcycleId));
  return rows
    .filter(
      (row) => expectationOf(calendar, row.id, day).kind === "DUE" && !withTakings.has(row.id),
    )
    .map((row) => ({ id: row.id, number: row.number }));
}

interface WeekSummary {
  readonly from: BusinessDay;
  readonly to: BusinessDay;
  readonly actual: number;
  readonly adjustedTarget: number;
  readonly adjustedRate: number | null;
}

/**
 * One day of the week on the Today screen that the week in force makes due:
 * how many motorcycles owed an entry that day, and how many have one.
 *
 * `expected` is zero on a day nothing owed one — a week before the first
 * motorcycle, a fleet at the garage — so the day still has its place in the
 * strip and reads as empty rather than vanishing. `state` is the domain's
 * reading of the two counts against the fleet's today (`coverageState`).
 *
 * The day on screen is in the strip even when the week does not make it due
 * (`owed` false): opened on a Saturday the drivers keep, the strip drew Monday
 * to Friday and today was nowhere in it.
 */
export interface WeekStripDay {
  readonly day: BusinessDay;
  readonly recorded: number;
  readonly expected: number;
  readonly state: CoverageState;
  readonly owed: boolean;
}

/** The week's due days and the day on screen, in order, from the coverage already computed. */
function weekDays(
  from: BusinessDay,
  to: BusinessDay,
  today: BusinessDay,
  shown: BusinessDay,
  calendar: Calendar,
  coverage: readonly DayCoverage[],
): WeekStripDay[] {
  const byDay = new Map(coverage.map((entry) => [entry.day, entry]));
  return daysBetween(from, to).flatMap((day) => {
    const owed = dayKindOn(calendar, day) === DayKind.DUE;
    if (!owed && day !== shown) return [];
    const entry = byDay.get(day);
    const recorded = entry?.recorded ?? 0;
    const expected = owed ? (entry?.operable ?? 0) : 0;
    return [
      { day, recorded, expected, state: coverageState(day, today, recorded, expected), owed },
    ];
  });
}

/**
 * Week summary and the week's days for the Today screen, from one
 * fleet/revenue load. The days still to record are `daysToRecord`'s.
 */
export async function todayOverview(
  day: BusinessDay,
  today: BusinessDay,
): Promise<{ week: WeekSummary; days: WeekStripDay[] }> {
  const from = startOfWeek(day);
  const to = endOfWeek(day);
  const [rows, revenues, calendar] = await Promise.all([
    motorcyclesForFigures(),
    revenuesForPerformance(from, to),
    fleetCalendar(from, to),
  ]);
  const motorcycles = rows.map(toPerformanceView);
  const overall = computePerformance(motorcycles, revenues, from, to, calendar);
  const coverage = coverageByDay(motorcycles, revenues, from, to, calendar);

  return {
    week: {
      from,
      to,
      actual: overall.actual,
      adjustedTarget: overall.adjustedTarget,
      adjustedRate: overall.adjustedRate,
    },
    days: weekDays(from, to, today, day, calendar, coverage),
  };
}
