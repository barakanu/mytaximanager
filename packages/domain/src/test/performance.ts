import { RevenueType, type ShortfallReason } from "../enums";
import {
  type Calendar,
  type DatedTerms,
  DayKind,
  type MotorcycleCalendarFacts,
  type RidePeriod,
  type StandDownPeriod,
  type SuspensionPeriod,
  type WeekKinds,
  type WorkingWeek,
  buildCalendar,
} from "../expectation";
import type { Weekday } from "../operating-terms";
import type { MotorcycleForPerformance, RevenueForPerformance } from "../performance";
import { type BusinessDay, toBusinessDay } from "../calendar/business-day";

/** A day long before any test's, from which a test fleet's defaults run. */
const LONG_AGO = toBusinessDay("2000-01-01");

/** A motorcycle of a test fleet: its number, and the periods the rule reads. */
export type TestBike = MotorcycleForPerformance & MotorcycleCalendarFacts;

/**
 * Motorcycle `number` of a test fleet, at a daily target of 6000, ridden by
 * `driver-<number>` from long ago: every day it is in service is due unless
 * the test says otherwise.
 */
export const bike = (
  number: number,
  enteredServiceOn: string | null,
  leftServiceOn: string | null = null,
  periods: {
    readonly terms?: readonly DatedTerms[];
    readonly standDowns?: readonly StandDownPeriod[];
    readonly rides?: readonly RidePeriod[];
  } = {},
): TestBike => ({
  id: `bike-${number}`,
  number,
  enteredServiceOn: enteredServiceOn === null ? null : toBusinessDay(enteredServiceOn),
  leftServiceOn: leftServiceOn === null ? null : toBusinessDay(leftServiceOn),
  terms: periods.terms ?? [{ startsOn: LONG_AGO, dailyTarget: 6000, maintenanceShare: 1000 }],
  standDowns: periods.standDowns ?? [],
  rides: periods.rides ?? [{ startsOn: LONG_AGO, endsOn: null, driverId: `driver-${number}` }],
});

/** A week from a day: the working days DUE, the others the driver's. */
export const weekFrom = (startsOn: string, workingDays: readonly Weekday[]): WorkingWeek => ({
  startsOn: toBusinessDay(startsOn),
  kinds: [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
    workingDays.includes(weekday as Weekday) ? DayKind.DUE : DayKind.DRIVER,
  ) as unknown as WeekKinds,
});

/** A period, as the tests write one. */
export const period = (startsOn: string, endsOn: string | null = null) => ({
  startsOn: toBusinessDay(startsOn),
  endsOn: endsOn === null ? null : toBusinessDay(endsOn),
});

/**
 * The calendar of a test fleet: one week from long ago with `workingDays`
 * DUE (or the weeks given), and the suspensions given.
 */
export const calendarOf = (
  fleet: readonly TestBike[],
  weeks: readonly Weekday[] | readonly WorkingWeek[],
  suspensions: readonly SuspensionPeriod[] = [],
): Calendar =>
  buildCalendar({
    weeks: isWeekList(weeks) ? weeks : [weekFrom(LONG_AGO, weeks)],
    motorcycles: fleet,
    suspensions,
  });

function isWeekList(
  weeks: readonly Weekday[] | readonly WorkingWeek[],
): weeks is readonly WorkingWeek[] {
  return weeks.length > 0 && typeof weeks[0] === "object";
}

/** What motorcycle `number` brought in on `day`, typed as a form would. */
export const takings = (
  number: number,
  day: string,
  amount: number,
  reason: ShortfallReason | null = null,
  target = 6000,
): RevenueForPerformance => ({
  motorcycleId: `bike-${number}`,
  day: toBusinessDay(day) as BusinessDay,
  amount,
  type:
    amount === 0 ? RevenueType.NONE : amount >= target ? RevenueType.FULL_DAY : RevenueType.PARTIAL,
  reason,
  target,
});
