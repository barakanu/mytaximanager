import { prisma } from "@mtm/database";
import {
  type BusinessDay,
  type Expectation,
  type MotorcycleStatus,
  type Retention,
  businessDayToDate,
  driverOnDutyOn,
  expectationOf,
  termsOn,
} from "@mtm/domain";
import { fleetCalendar } from "../fleet/calendar";
import { advancesCollectedOn } from "./retention";
import { REVENUE_SELECTION, type RevenueRecord } from "./revenues";

/**
 * The day screen: every motorcycle in service that day, what it owes that day
 * (`expectationOf`), whoever rode it, and the takings recorded for it — or
 * none yet.
 */

export interface DayStatusRow {
  readonly motorcycle: {
    readonly id: string;
    readonly number: number;
    readonly make: string;
    readonly status: MotorcycleStatus;
    /** The terms in force that day. */
    readonly dailyTarget: number;
    readonly maintenanceShare: number;
  };
  /**
   * What the day owes: `DUE` and `NO_DRIVER` are asked for their takings;
   * a stand-down, the driver's day and a rest day are not, and the screen
   * says which it is. Never `OUT_OF_SERVICE`: those are not listed.
   */
  readonly expectation: Expectation;
  /** Who rode it that day; `null` when nobody did, or their rider was suspended. */
  readonly driver: { readonly id: string; readonly name: string } | null;
  readonly revenue: RevenueRecord | null;
  /** The advance collected out of those takings, when one was (`advancesCollectedOn`). */
  readonly retention: Retention | null;
  /**
   * What whoever rode it paid back on their advances that day on their own —
   * a collection recorded apart from the takings, into either account; zero
   * when nothing was, or when nobody rode.
   */
  readonly repaidApart: number;
}

/** What is recorded for a day, what is still missing, and what is not asked. */
export async function dayStatus(day: BusinessDay): Promise<DayStatusRow[]> {
  const date = businessDayToDate(day);
  const [calendar, motorcycles, revenues] = await Promise.all([
    fleetCalendar(day, day),
    prisma.motorcycle.findMany({
      // In service is decided by the dates: the calendar says the rest.
      where: {
        enteredServiceOn: { not: null, lte: date },
        OR: [{ leftServiceOn: null }, { leftServiceOn: { gte: date } }],
      },
      select: {
        id: true,
        number: true,
        make: true,
        status: true,
        assignments: {
          where: { startsOn: { lte: date }, OR: [{ endsOn: null }, { endsOn: { gte: date } }] },
          select: { driver: { select: { id: true, name: true } } },
          // Same ordering as `driverOnDuty`, which decides who a day's takings
          // are attributed to. Without it the screen and the ledger could name
          // different people for the same day, and the database's own row order
          // would be the only reason why.
          orderBy: { startsOn: "desc" },
          take: 1,
        },
      },
      orderBy: { number: "asc" },
    }),
    prisma.revenue.findMany({ where: { date, voidedAt: null }, select: REVENUE_SELECTION }),
  ]);

  const byMotorcycle = new Map(revenues.map((revenue) => [revenue.motorcycle.id, revenue]));
  const collected = await advancesCollectedOn(date, revenues);

  return motorcycles.map((motorcycle) => {
    const expectation = expectationOf(calendar, motorcycle.id, day);
    const terms = termsOn(calendar, motorcycle.id, day);
    const rider = motorcycle.assignments[0]?.driver ?? null;
    const onDuty = driverOnDutyOn(calendar, motorcycle.id, day);
    return {
      motorcycle: {
        id: motorcycle.id,
        number: motorcycle.number,
        make: motorcycle.make,
        status: motorcycle.status,
        dailyTarget: terms.dailyTarget,
        maintenanceShare: terms.maintenanceShare,
      },
      expectation,
      // A suspended rider is not on duty: the screen does not name them as
      // if the motorcycle had a driver that day.
      driver: onDuty === null ? null : rider,
      revenue: byMotorcycle.get(motorcycle.id) ?? null,
      retention: collected.withTakings.get(byMotorcycle.get(motorcycle.id)?.id ?? "") ?? null,
      repaidApart: onDuty === null ? 0 : (collected.apartByDriver.get(onDuty) ?? 0),
    };
  });
}
