import { type BusinessDay, addDays, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { type AssignmentModel, type Prisma, prisma, violatesConstraint } from "@mtm/database";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { lockRow, shareLockRow } from "../shared/locks";
import { assertNotInTheFuture } from "../shared/terms";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";

/**
 * Who rides which motorcycle, and over which days.
 *
 * Every writer here — a new ride, a handover, the end of a ride, the first
 * rider of a motorcycle or a driver being added — asks `assertMayRide` before
 * it writes, and translates the database's overlap refusal the same way.
 */

/** One ride: who, on which motorcycle, from which day to which (`null`: still riding). */
interface Ride {
  readonly motorcycleId: string;
  readonly driverId: string;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

/** Does the ride run past `lastDay` — or is there no known last day to keep within? */
function ridesPast(ride: Ride, lastDay: Date | null): boolean {
  if (!lastDay) return true;
  const last = dateToBusinessDay(lastDay);
  return ride.startsOn > last || ride.endsOn === null || ride.endsOn > last;
}

/**
 * Whether this ride may stand on the books.
 *
 * Nobody rides a motorcycle after the day it left the fleet, and nobody rides
 * after the day they left: not from a later day, and not on a ride left open or
 * running past it — which is what an end moved later would do. A driver marked
 * as gone with no leaving day rides nothing, and an anonymised one rides
 * nothing again.
 *
 * Both rows are held shared, as takings hold them: an edit of either set of
 * dates waits for this write, and a write after that edit reads the dates it
 * wrote rather than those it replaced. A writer that also takes an
 * assignment's row asks this first: a motorcycle, then a driver, then an
 * assignment (`shared/locks.ts`).
 */
async function assertMayRide(tx: Prisma.TransactionClient, ride: Ride): Promise<void> {
  await shareLockRow(tx, "motorcycles", ride.motorcycleId);
  await shareLockRow(tx, "drivers", ride.driverId);
  const motorcycle = await tx.motorcycle.findUnique({
    where: { id: ride.motorcycleId },
    select: { leftServiceOn: true },
  });
  if (!motorcycle) throw notFound("motorcycle.one");
  const driver = await tx.driver.findUnique({
    where: { id: ride.driverId },
    select: { status: true, leftOn: true, anonymizedAt: true },
  });
  if (!driver) throw notFound("driver.one");

  if (driver.anonymizedAt || (driver.status === "LEFT" && ridesPast(ride, driver.leftOn))) {
    throw conflict("driver.cannotAssignLeft", "A driver who has left cannot ride then");
  }
  if (motorcycle.leftServiceOn && ridesPast(ride, motorcycle.leftServiceOn)) {
    throw conflict("validation.assignmentAfterExit", "The motorcycle has left the fleet by then");
  }
}

/**
 * Rethrows a failed write, with the database's overlap refusal translated.
 *
 * The database refuses two drivers on one motorcycle over overlapping days;
 * that guarantee keeps a past day's takings attributable to exactly one
 * person, so the refusal reaches every caller — a form, a revert — with its
 * catalogue key rather than as an unexplained failure.
 */
export function rethrowOverlap(error: unknown): never {
  if (violatesConstraint(error, "assignments_do_not_overlap")) {
    throw conflict(
      "driver.overlapError",
      "That motorcycle is already assigned to another driver over this period",
    );
  }
  throw error;
}

const ASSIGNMENT: MasterData<AssignmentModel> = {
  table: "assignments",
  entityType: "Assignment",
  missing: "driver.assignment",
  find: (tx, id) => tx.assignment.findUnique({ where: { id } }),
};

/**
 * Puts a driver on a motorcycle from a day, inside the caller's transaction.
 *
 * For the record that is created together with its first assignment: a new
 * motorcycle with the driver who takes it, a new driver with the motorcycle they
 * take. Done as two forms, the manager registered the record, found it, opened
 * a second form and typed the same day again; done here, both land or neither
 * does. The first day is one the caller has already held to the fleet's
 * calendar. The ride runs until the motorcycle left, when it has — never open
 * past that — and `assertMayRide` decides whether it may run at all. The
 * database's overlap refusal is the caller's to translate through
 * `rethrowOverlap`, since it surfaces only when the transaction commits.
 */
export async function openAssignment(
  tx: Prisma.TransactionClient,
  input: { motorcycleId: string; driverId: string; startsOn: BusinessDay },
  actorId: string,
): Promise<void> {
  const motorcycle = await tx.motorcycle.findUnique({
    where: { id: input.motorcycleId },
    select: { leftServiceOn: true },
  });
  const endsOn = motorcycle?.leftServiceOn ? dateToBusinessDay(motorcycle.leftServiceOn) : null;
  await assertMayRide(tx, { ...input, endsOn });

  await createMasterData(tx, ASSIGNMENT, actorId, () =>
    tx.assignment.create({
      data: {
        motorcycleId: input.motorcycleId,
        driverId: input.driverId,
        startsOn: businessDayToDate(input.startsOn),
        endsOn: endsOn ? businessDayToDate(endsOn) : null,
      },
    }),
  );
}

/**
 * Ends every assignment still running past a day, on that day.
 *
 * For a driver who left or a motorcycle that left the fleet. An assignment that
 * only starts after that day cannot be ended before it began; it is refused
 * rather than silently deleted, because it is somebody's record of who rode.
 */
export async function closeAssignments(
  tx: Prisma.TransactionClient,
  subject: { motorcycleId: string } | { driverId: string },
  lastDay: BusinessDay,
  actorId: string,
  /** Every UPDATE on an assignment is explained, this one included. */
  reason: string,
): Promise<void> {
  const date = businessDayToDate(lastDay);
  const running = await tx.assignment.findMany({
    where: { ...subject, OR: [{ endsOn: null }, { endsOn: { gt: date } }] },
    select: { id: true },
  });
  for (const { id } of running) {
    await updateMasterData(tx, ASSIGNMENT, id, { actorId, reason }, async (assignment) => {
      if (assignment.startsOn > date) {
        throw invalidInput(
          "validation.assignmentAfterExit",
          "An assignment starts after the day it would have to end",
        );
      }
      return tx.assignment.update({ where: { id }, data: { endsOn: date } });
    });
  }
}

/** The end of one ride, and why it moves. */
export interface EndAssignmentInput {
  readonly id: string;
  /** The last day the driver rode that motorcycle. */
  readonly endsOn: BusinessDay;
  readonly reason: string;
}

/**
 * Ends an assignment, or corrects the day an ended one stopped.
 *
 * The date is the last day the driver rode that motorcycle: never before the
 * first, never ahead of the fleet's calendar, never past the day the
 * motorcycle or the driver left (`assertMayRide`, as for every other ride), and
 * never onto another driver's days — the database refuses the overlap and the
 * refusal is translated. The ride's motorcycle and driver are held before its
 * own row, in the order every writer of rides keeps.
 */
export async function endAssignment(
  input: EndAssignmentInput,
  actor: Actor,
  today: BusinessDay,
): Promise<void> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  assertNotInTheFuture(input.endsOn, today, "endsOn");
  const change = { actorId: actor.id, reason };
  try {
    await prisma.$transaction(async (tx) => {
      await holdRideParties(tx, input.id);
      await updateMasterData(tx, ASSIGNMENT, input.id, change, async (before) => {
        const startsOn = dateToBusinessDay(before.startsOn);
        if (input.endsOn < startsOn) {
          throw invalidInput(
            "validation.endBeforeStart",
            "An assignment cannot end before it starts",
          );
        }
        await assertMayRide(tx, { ...before, startsOn, endsOn: input.endsOn });
        return tx.assignment.update({
          where: { id: input.id },
          data: { endsOn: businessDayToDate(input.endsOn) },
        });
      });
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/**
 * Holds, shared, the motorcycle and the driver of the ride `id` names, before
 * its own row is taken: the order every writer of rides keeps. A driver who
 * leaves holds their row and then takes their rides; a ride held first and
 * its driver second would wait on that writer while it waited on this one.
 */
async function holdRideParties(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const ride = await tx.assignment.findUnique({
    where: { id },
    select: { motorcycleId: true, driverId: true },
  });
  if (!ride) throw notFound("driver.assignment");
  await shareLockRow(tx, "motorcycles", ride.motorcycleId);
  await shareLockRow(tx, "drivers", ride.driverId);
}

/**
 * Puts a ride back as a change on its trail found it, for `revertChange`.
 *
 * The change being undone may be the one that ended this ride when its driver
 * or its motorcycle left the fleet. Written back unchecked, the old end would
 * put a departed driver back on the roster, or a motorcycle that is gone back
 * on the road; so the ride it puts back is judged as every other ride is
 * (`assertMayRide`), under the same locks, in the same order. Recorded as a
 * REVERT.
 */
export async function restoreAssignment({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const ride: Ride = {
    motorcycleId: restoredText(snapshot.motorcycleId),
    driverId: restoredText(snapshot.driverId),
    startsOn: restoredDay(snapshot.startsOn),
    endsOn: restoredOptionalDay(snapshot.endsOn),
  };
  assertNotInTheFuture(ride.startsOn, today, "startsOn");
  if (ride.endsOn) assertNotInTheFuture(ride.endsOn, today, "endsOn");
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  try {
    await prisma.$transaction(async (tx) => {
      await assertMayRide(tx, ride);
      await updateMasterData(tx, ASSIGNMENT, id, change, () =>
        tx.assignment.update({
          where: { id },
          data: {
            motorcycleId: ride.motorcycleId,
            driverId: ride.driverId,
            startsOn: businessDayToDate(ride.startsOn),
            endsOn: ride.endsOn ? businessDayToDate(ride.endsOn) : null,
            notes: restoredOptionalText(snapshot.notes),
          },
        }),
      );
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

export interface ReplaceDriverInput {
  readonly motorcycleId: string;
  /** Who rides the motorcycle from `startsOn`. */
  readonly driverId: string;
  /** The first day the new rider rides it. */
  readonly startsOn: BusinessDay;
  readonly notes?: string | null | undefined;
  /** Why the roster is changing. Required — every UPDATE on an assignment is explained. */
  readonly reason: string;
}

/**
 * What a replacement did, so a screen can say it.
 *
 * - `assigned`: nobody rode the motorcycle that day; the driver now does.
 * - `handedOver`: the previous rider stops the day before, the new one starts.
 * - `corrected`: the previous rider's assignment began that very day, so it was
 *   the wrong person on those days rather than a handover: the assignment now
 *   names the new rider.
 */
export type ReplaceDriverOutcome = "assigned" | "handedOver" | "corrected";

/**
 * Puts a driver on a motorcycle, taking over from whoever rides it that day.
 *
 * A handover is two writes that only make sense together: the running
 * assignment ends the day before, and the new one starts. Done as two separate
 * forms, the obvious answer to both dates — today — was refused, because an
 * assignment's days include its last one and one motorcycle has one rider a
 * day. Here both happen in one transaction.
 *
 * Takes the motorcycle row first, which waits for takings being recorded for
 * it (they hold it shared) and for another handover of the same motorcycle, so
 * the assignment read below is the one the takings are attributed by. The new
 * rider's days are what `assertMayRide` judges: from `startsOn` to the end the
 * previous rider had, or open, and never past the motorcycle's exit.
 */
export async function replaceDriver(
  input: ReplaceDriverInput,
  actor: Actor,
  today: BusinessDay,
): Promise<ReplaceDriverOutcome> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  assertNotInTheFuture(input.startsOn, today, "startsOn");
  const start = businessDayToDate(input.startsOn);
  const change = { actorId: actor.id, reason };

  try {
    return await prisma.$transaction(async (tx) => {
      // The motorcycle, then the new rider, then the ride running that day:
      // the order every writer of rides keeps (`shared/locks.ts`).
      await lockRow(tx, "motorcycles", input.motorcycleId);
      await shareLockRow(tx, "drivers", input.driverId);
      const motorcycle = await tx.motorcycle.findUnique({
        where: { id: input.motorcycleId },
        select: { leftServiceOn: true },
      });
      if (!motorcycle) throw notFound("motorcycle.one");
      // A motorcycle that has left the fleet is ridden until that day at the
      // latest, so what is opened here ends there rather than running on.
      const exit = motorcycle.leftServiceOn;

      // Locked as it is found. A driver marked as gone at this moment closes
      // their assignment without taking the motorcycle; this waits for that
      // and reads the end it wrote, rather than overwriting it with a later one.
      const [covering] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM assignments
        WHERE "motorcycleId" = ${input.motorcycleId}::uuid
          AND "startsOn" <= ${input.startsOn}::date
          AND ("endsOn" IS NULL OR "endsOn" >= ${input.startsOn}::date)
        ORDER BY "startsOn" DESC
        LIMIT 1
        FOR UPDATE
      `;
      const current = covering
        ? await tx.assignment.findUnique({ where: { id: covering.id } })
        : null;

      // The new rider takes the rest of the previous one's days: to the end it
      // already had, or open when it had none — never past the motorcycle's exit.
      const endsOn = current?.endsOn && (!exit || current.endsOn < exit) ? current.endsOn : exit;
      await assertMayRide(tx, {
        motorcycleId: input.motorcycleId,
        driverId: input.driverId,
        startsOn: input.startsOn,
        endsOn: endsOn ? dateToBusinessDay(endsOn) : null,
      });
      const ride = () =>
        createMasterData(tx, ASSIGNMENT, actor.id, () =>
          tx.assignment.create({
            data: {
              motorcycleId: input.motorcycleId,
              driverId: input.driverId,
              startsOn: start,
              endsOn,
              notes: input.notes ?? null,
            },
          }),
        );

      if (!current) {
        await ride();
        return "assigned";
      }

      if (current.driverId === input.driverId) {
        throw conflict("driver.alreadyRiding", "That driver already rides this motorcycle then");
      }

      if (current.startsOn.getTime() === start.getTime()) {
        await updateMasterData(tx, ASSIGNMENT, current.id, change, (before) =>
          tx.assignment.update({
            where: { id: before.id },
            data: { driverId: input.driverId, notes: input.notes ?? before.notes },
          }),
        );
        return "corrected";
      }

      await updateMasterData(tx, ASSIGNMENT, current.id, change, (before) =>
        tx.assignment.update({
          where: { id: before.id },
          data: { endsOn: businessDayToDate(addDays(input.startsOn, -1)) },
        }),
      );
      await ride();
      return "handedOver";
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

export interface Rider {
  readonly assignmentId: string;
  readonly driverId: string;
  /** Empty once the driver has been anonymised. */
  readonly driverName: string;
  readonly since: BusinessDay;
}

/**
 * Who rides each motorcycle on a day, keyed by motorcycle.
 *
 * For the screens that name a motorcycle and have to say who is on it: a
 * picker that offered "Moto 3" without its rider invited the handover the
 * database then refused.
 */
export async function ridersOn(day: BusinessDay): Promise<Map<string, Rider>> {
  const date = businessDayToDate(day);
  const rows = await prisma.assignment.findMany({
    where: { startsOn: { lte: date }, OR: [{ endsOn: null }, { endsOn: { gte: date } }] },
    select: {
      id: true,
      motorcycleId: true,
      driverId: true,
      startsOn: true,
      driver: { select: { name: true } },
    },
    orderBy: { startsOn: "desc" },
  });
  const riders = new Map<string, Rider>();
  for (const row of rows) {
    if (riders.has(row.motorcycleId)) continue;
    riders.set(row.motorcycleId, {
      assignmentId: row.id,
      driverId: row.driverId,
      driverName: row.driver.name,
      since: dateToBusinessDay(row.startsOn),
    });
  }
  return riders;
}
