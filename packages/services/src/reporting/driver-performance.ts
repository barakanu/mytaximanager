import { prisma } from "@mtm/database";
import {
  type BusinessDay,
  type ShortfallReason,
  dateToBusinessDay,
  expectationOf,
  isPlannedStandDown,
  owesTarget,
  percentageOf,
} from "@mtm/domain";
import { dayRange } from "../shared/day-window";
import { fleetCalendar } from "../fleet/calendar";
import { type DriverAdvances, openAdvancesByDriver } from "../documents/debt-balances";

/**
 * What each driver brings in.
 *
 * The performance screen reads the fleet motorcycle by motorcycle, which is
 * the right unit for a machine that costs money. A driver is the other unit:
 * the same motorcycle ridden by two people over a quarter can tell two
 * different stories, and a day's takings carry the driver who handed them
 * over. Nothing here is a new calculation — the counts follow the domain's
 * `computePerformance` rule for rule, applied to a driver's days rather than a
 * motorcycle's — but a day nobody was assigned to is nobody's, so the rows add
 * up to the fleet's takings only when every day had a rider.
 *
 * Attribution is the `driverId` frozen on each live revenue at write time (who
 * was on duty that day), not the roster as it stands now. Correcting an
 * assignment later does not move past takings between drivers; correcting the
 * revenue itself (void + successor) re-resolves the rider for that day. That
 * is deliberate: figures already reported for a driver must not silently move
 * because someone fixed a later assignment.
 */

interface DriverDaysByReason {
  readonly reason: ShortfallReason;
  readonly days: number;
}

export interface DriverPerformanceRow {
  /** Empty name once the driver has been anonymised. */
  readonly driver: { readonly id: string; readonly name: string };
  /** Days that brought something in, short of the target or not. */
  readonly daysWorked: number;
  /** Days recorded with nothing in, whatever the reason. */
  readonly daysWithoutTakings: number;
  /** Those days by reason, most frequent first. */
  readonly daysWithoutTakingsByReason: readonly DriverDaysByReason[];
  /** Of the days without takings, the ones the driver simply did not come. */
  readonly absences: number;
  readonly actual: number;
  /** The targets of the driver's days, planned stand-downs left out. */
  readonly adjustedTarget: number;
  readonly adjustedRate: number | null;
  /** What the driver still owes on advances, or null when nothing. */
  readonly advances: DriverAdvances | null;
}

/**
 * Every driver with a recorded day in the period, by takings, largest first —
 * or, with `driverId`, that one driver's row alone, read from that driver's
 * days only (a driver's own page asks for nobody else's takings).
 *
 * Read from the takings rather than from the roster: a driver who has since
 * left, or been anonymised, still rode those days and still appears here for
 * them.
 */
export async function driverPerformance(
  from: BusinessDay,
  to: BusinessDay,
  { driverId }: { readonly driverId?: string } = {},
): Promise<DriverPerformanceRow[]> {
  const [revenues, advances, calendar] = await Promise.all([
    prisma.revenue.findMany({
      where: { voidedAt: null, date: dayRange(from, to), driverId: driverId ?? { not: null } },
      select: {
        motorcycleId: true,
        date: true,
        amount: true,
        reason: true,
        target: true,
        driver: { select: { id: true, name: true } },
      },
    }),
    openAdvancesByDriver(),
    fleetCalendar(from, to),
  ]);

  interface Tally {
    driver: { id: string; name: string };
    daysWorked: number;
    daysWithoutTakings: number;
    byReason: Map<ShortfallReason, number>;
    actual: number;
    adjustedTarget: number;
  }
  const tallies = new Map<string, Tally>();

  for (const revenue of revenues) {
    if (!revenue.driver) continue;
    let tally = tallies.get(revenue.driver.id);
    if (!tally) {
      tally = {
        driver: revenue.driver,
        daysWorked: 0,
        daysWithoutTakings: 0,
        byReason: new Map(),
        actual: 0,
        adjustedTarget: 0,
      };
      tallies.set(revenue.driver.id, tally);
    }
    tally.actual += revenue.amount;
    // As `computePerformance` reads a day that owed nothing — a driver who
    // came in on their own day or a rest day: its takings are cash and count
    // as collected, and it sets no target and is no day worked or lost.
    const day = dateToBusinessDay(revenue.date);
    if (!owesTarget(expectationOf(calendar, revenue.motorcycleId, day))) continue;
    // The same rule as the fleet's figure: a stand-down decided in advance
    // takes its day off the target, whatever it collected.
    if (!isPlannedStandDown(revenue.reason)) tally.adjustedTarget += revenue.target;
    if (revenue.amount > 0) {
      if (!isPlannedStandDown(revenue.reason)) tally.daysWorked += 1;
      continue;
    }
    tally.daysWithoutTakings += 1;
    if (revenue.reason) {
      tally.byReason.set(revenue.reason, (tally.byReason.get(revenue.reason) ?? 0) + 1);
    }
  }

  return [...tallies.values()]
    .map((tally) => ({
      driver: tally.driver,
      daysWorked: tally.daysWorked,
      daysWithoutTakings: tally.daysWithoutTakings,
      daysWithoutTakingsByReason: [...tally.byReason.entries()]
        .map(([reason, days]) => ({ reason, days }))
        .sort((a, b) => b.days - a.days || a.reason.localeCompare(b.reason)),
      absences: tally.byReason.get("DRIVER_ABSENT") ?? 0,
      actual: tally.actual,
      adjustedTarget: tally.adjustedTarget,
      adjustedRate: percentageOf(tally.actual, tally.adjustedTarget),
      advances: advances.get(tally.driver.id) ?? null,
    }))
    .sort((a, b) => b.actual - a.actual || a.driver.name.localeCompare(b.driver.name));
}
