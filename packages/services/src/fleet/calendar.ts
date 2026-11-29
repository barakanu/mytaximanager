import { prisma } from "@mtm/database";
import {
  type BusinessDay,
  type Calendar,
  type DayKind,
  type StandDownReason,
  buildCalendar,
  businessDayToDate,
  dateToBusinessDay,
  weekKindsOf,
} from "@mtm/domain";

/**
 * The fleet's calendar over a range: every period the rule reads
 * (`expectationOf`), read once for the request.
 *
 * Five queries whatever the range and the fleet: the weeks, the motorcycles
 * with their dates and terms, and the stand-downs, rides and suspensions that
 * touch the range. Every motorcycle-day is then a lookup in memory. A screen
 * that asked the database per motorcycle, or per day, made a year of a fleet
 * cost a year of round trips.
 *
 * The weeks and a motorcycle's terms are read whole: they are a handful of
 * rows, and one that began before the range is the one in force at its start.
 */
export async function fleetCalendar(from: BusinessDay, to: BusinessDay): Promise<Calendar> {
  const start = businessDayToDate(from);
  const end = businessDayToDate(to);
  const touchesRange = {
    startsOn: { lte: end },
    OR: [{ endsOn: null }, { endsOn: { gte: start } }],
  };
  const [weeks, motorcycles, standDowns, rides, suspensions] = await Promise.all([
    prisma.workingWeek.findMany(),
    prisma.motorcycle.findMany({
      select: {
        id: true,
        enteredServiceOn: true,
        leftServiceOn: true,
        terms: { select: { startsOn: true, dailyTarget: true, maintenanceShare: true } },
      },
    }),
    prisma.motorcycleStandDown.findMany({
      where: { voidedAt: null, ...touchesRange },
      select: { id: true, motorcycleId: true, startsOn: true, endsOn: true, reason: true },
    }),
    prisma.assignment.findMany({
      where: touchesRange,
      select: { motorcycleId: true, driverId: true, startsOn: true, endsOn: true },
    }),
    prisma.driverSuspension.findMany({
      where: { voidedAt: null, ...touchesRange },
      select: { driverId: true, startsOn: true, endsOn: true },
    }),
  ]);

  const standDownsOf = groupBy(standDowns, (row) => row.motorcycleId);
  const ridesOf = groupBy(rides, (row) => row.motorcycleId);
  return buildCalendar({
    weeks: weeks.map((week) => ({
      startsOn: dateToBusinessDay(week.startsOn),
      // Text under a CHECK allowing exactly the domain's kinds.
      kinds: weekKindsOf(week as typeof week & Record<Weekdays, DayKind>),
    })),
    motorcycles: motorcycles.map((motorcycle) => ({
      id: motorcycle.id,
      enteredServiceOn: dayOrNull(motorcycle.enteredServiceOn),
      leftServiceOn: dayOrNull(motorcycle.leftServiceOn),
      terms: motorcycle.terms.map((terms) => ({
        ...terms,
        startsOn: dateToBusinessDay(terms.startsOn),
      })),
      standDowns: (standDownsOf.get(motorcycle.id) ?? []).map((row) => ({
        ...periodOf(row),
        id: row.id,
        // Text under a CHECK allowing exactly the domain's reasons.
        reason: row.reason as StandDownReason,
      })),
      rides: (ridesOf.get(motorcycle.id) ?? []).map((row) => ({
        ...periodOf(row),
        driverId: row.driverId,
      })),
    })),
    suspensions: suspensions.map((row) => ({ ...periodOf(row), driverId: row.driverId })),
  });
}

type Weekdays = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";

function dayOrNull(value: Date | null): BusinessDay | null {
  return value ? dateToBusinessDay(value) : null;
}

function periodOf(row: { readonly startsOn: Date; readonly endsOn: Date | null }) {
  return { startsOn: dateToBusinessDay(row.startsOn), endsOn: dayOrNull(row.endsOn) };
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/**
 * The live period covering `day` among one record's periods — a
 * motorcycle's stand-downs, a driver's suspensions — voided ones left out:
 * what its page says it is in today.
 */
export function liveOn<
  Period extends {
    readonly startsOn: BusinessDay;
    readonly endsOn: BusinessDay | null;
    readonly voidedAt: Date | null;
  },
>(periods: readonly Period[], day: BusinessDay): Period | undefined {
  return periods.find(
    (period) =>
      period.voidedAt === null &&
      period.startsOn <= day &&
      (period.endsOn === null || period.endsOn >= day),
  );
}
