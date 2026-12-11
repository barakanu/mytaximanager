import { prisma } from "@mtm/database";
import {
  type BusinessDay,
  type RevenueType,
  type ShortfallReason,
  dateToBusinessDay,
  expectationOf,
  isFleetManager,
  isPlannedStandDown,
  owesTarget,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { type DriverAdvances, openAdvancesByDriver } from "../documents/debt-balances";
import { fleetCalendar } from "../fleet/calendar";
import type { Actor } from "../shared/actor";
import { dayRange } from "../shared/day-window";

/**
 * What a driver handed over, day by day, and what they still owe: the account
 * a manager sends the driver, so the two read the same figures.
 *
 * A driver has no account of their own and needs none. What settles an
 * argument about a short day is a written list both sides can read on the
 * telephone they already have, sent from the books rather than typed from
 * memory. The days are the takings recorded under the driver's name — the
 * rider frozen on each one at write time, as the performance screen reads
 * them — and what is owed is every advance and short day still open.
 */

export interface DriverStatementDay {
  readonly day: BusinessDay;
  readonly motorcycleNumber: number;
  readonly amount: number;
  /** What the day asked for: zero on a day the week asked nothing of, or a stand-down decided ahead. */
  readonly expected: number;
  readonly type: RevenueType;
  readonly reason: ShortfallReason | null;
}

export interface DriverStatement {
  readonly driver: { readonly id: string; readonly name: string };
  /** The fleet's own name, as the driver knows the business that employs them. */
  readonly fleetName: string;
  /** The manager's alone; null for anyone else, and when none is on file. */
  readonly phone: string | null;
  readonly from: BusinessDay;
  readonly to: BusinessDay;
  /** Oldest first. */
  readonly days: readonly DriverStatementDay[];
  readonly paid: number;
  readonly expected: number;
  /** Advances and short days still open today; null when nothing is owed. */
  readonly owes: DriverAdvances | null;
}

/** One driver's account over `from`–`to`, as the reader may see it. */
export async function driverStatement(
  actor: Actor,
  driverId: string,
  from: BusinessDay,
  to: BusinessDay,
): Promise<DriverStatement> {
  const [driver, fleet, revenues, advances, calendar] = await Promise.all([
    prisma.driver.findFirst({
      where: { id: driverId, fleetId: actor.fleetId },
      select: { id: true, name: true, phone: true },
    }),
    prisma.fleet.findUniqueOrThrow({ where: { id: actor.fleetId }, select: { name: true } }),
    prisma.revenue.findMany({
      where: { voidedAt: null, driverId, date: dayRange(from, to) },
      select: {
        date: true,
        amount: true,
        target: true,
        type: true,
        reason: true,
        motorcycleId: true,
        motorcycle: { select: { number: true } },
      },
      orderBy: [{ date: "asc" }, { motorcycle: { number: "asc" } }],
    }),
    openAdvancesByDriver(),
    fleetCalendar(from, to),
  ]);
  if (!driver) throw notFound("driver.one");

  const days = revenues.map((revenue): DriverStatementDay => {
    const day = dateToBusinessDay(revenue.date);
    const asked =
      owesTarget(expectationOf(calendar, revenue.motorcycleId, day)) &&
      !isPlannedStandDown(revenue.reason);
    return {
      day,
      motorcycleNumber: revenue.motorcycle.number,
      amount: revenue.amount,
      expected: asked ? revenue.target : 0,
      type: revenue.type,
      reason: revenue.reason,
    };
  });

  return {
    driver: { id: driver.id, name: driver.name },
    fleetName: fleet.name,
    phone: isFleetManager(actor.role) ? driver.phone : null,
    from,
    to,
    days,
    paid: days.reduce((sum, day) => sum + day.amount, 0),
    expected: days.reduce((sum, day) => sum + day.expected, 0),
    owes: advances.get(driver.id) ?? null,
  };
}

export interface TakingsReceipt {
  readonly fleetName: string;
  readonly driverName: string;
  /** The manager's alone; null when none is on file. */
  readonly phone: string | null;
  readonly amount: number;
  readonly motorcycleNumber: number;
  readonly day: BusinessDay;
  /** What the driver still owes once this day is counted; null when nothing. */
  readonly owes: DriverAdvances | null;
}

/**
 * The receipt for one day's takings, for the driver who handed them over —
 * or null when there is nobody to send it to: no rider on the day, a record
 * that was voided, or a reader who is not a manager.
 */
export async function takingsReceipt(
  actor: Actor,
  revenueId: string,
): Promise<TakingsReceipt | null> {
  if (!isFleetManager(actor.role)) return null;
  const revenue = await prisma.revenue.findFirst({
    where: { id: revenueId, fleetId: actor.fleetId, voidedAt: null, driverId: { not: null } },
    select: {
      date: true,
      amount: true,
      motorcycle: { select: { number: true } },
      driver: { select: { id: true, name: true, phone: true, anonymizedAt: true } },
      fleet: { select: { name: true } },
    },
  });
  if (!revenue?.driver || revenue.driver.anonymizedAt) return null;
  const advances = await openAdvancesByDriver();
  return {
    fleetName: revenue.fleet.name,
    driverName: revenue.driver.name,
    phone: revenue.driver.phone,
    amount: revenue.amount,
    motorcycleNumber: revenue.motorcycle.number,
    day: dateToBusinessDay(revenue.date),
    owes: advances.get(revenue.driver.id) ?? null,
  };
}
