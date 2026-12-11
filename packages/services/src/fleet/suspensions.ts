import { type DriverSuspensionModel, type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type {
  CorrectSuspensionInput,
  EndPeriodInput,
  SuspensionInput,
} from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredOptionalDay,
  restoredOptionalText,
} from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { shareLockRow } from "../shared/locks";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { assertPeriodCalendar, assertPeriodLive, rethrowPeriodOverlap } from "./period-calendar";

/**
 * A driver kept off duty over a period.
 *
 * "Suspended" is derived from it and nowhere stored: on those days the
 * driver's motorcycle has nobody on duty, so it owes a loss rather than an
 * entry in their name, and takings recorded then are attributed to nobody.
 * Declared from a day that has happened, ended by its last day, corrected in
 * place with a reason, voided when declared by mistake, never deleted. It
 * lies inside the driver's time with the fleet, and two live periods of one
 * driver never overlap.
 */

export interface SuspensionRecord {
  readonly id: string;
  readonly driverId: string;
  readonly startsOn: BusinessDay;
  /** `null` while it runs. */
  readonly endsOn: BusinessDay | null;
  readonly notes: string | null;
  readonly createdBy: { readonly id: string; readonly name: string } | null;
  readonly createdAt: Date;
  readonly voidedAt: Date | null;
  readonly voidReason: string | null;
}

const SUSPENSION_SELECT = {
  id: true,
  driverId: true,
  startsOn: true,
  endsOn: true,
  notes: true,
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
  voidedAt: true,
  voidReason: true,
} as const;

type SuspensionRow = Prisma.DriverSuspensionGetPayload<{ select: typeof SUSPENSION_SELECT }>;

function toSuspensionView(row: SuspensionRow): SuspensionRecord {
  return {
    ...row,
    startsOn: dateToBusinessDay(row.startsOn),
    endsOn: row.endsOn ? dateToBusinessDay(row.endsOn) : null,
  };
}

/** A driver's suspensions, voided ones included, the latest first. */
export async function suspensionsOf(driverId: string): Promise<SuspensionRecord[]> {
  const rows = await prisma.driverSuspension.findMany({
    where: { driverId },
    select: SUSPENSION_SELECT,
    orderBy: [{ startsOn: "desc" }, { id: "desc" }],
  });
  return rows.map(toSuspensionView);
}

/** The live suspension each driver is under on `day`, keyed by driver. */
export async function suspensionsOn(day: BusinessDay): Promise<Map<string, SuspensionRecord>> {
  const date = businessDayToDate(day);
  const rows = await prisma.driverSuspension.findMany({
    where: {
      voidedAt: null,
      startsOn: { lte: date },
      OR: [{ endsOn: null }, { endsOn: { gte: date } }],
    },
    select: SUSPENSION_SELECT,
  });
  return new Map(rows.map((row) => [row.driverId, toSuspensionView(row)]));
}

interface Span {
  readonly driverId: string;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

/**
 * Whether this period may stand: its days have happened and are in order,
 * and it lies inside the driver's time with the fleet — from the day they
 * joined, ended by the day they left. An anonymised driver takes none. Their
 * row is held shared, as a ride holds it.
 */
async function assertFits(
  tx: Prisma.TransactionClient,
  span: Span,
  today: BusinessDay,
): Promise<void> {
  await assertPeriodCalendar(tx, span, today, "A suspension cannot end before it starts");
  await shareLockRow(tx, "drivers", span.driverId);
  const driver = await tx.driver.findUnique({
    where: { id: span.driverId },
    select: { joinedOn: true, leftOn: true, anonymizedAt: true },
  });
  if (!driver) throw notFound("driver.one");
  if (driver.anonymizedAt) {
    throw conflict("driver.anonymizedLocked", "An anonymised driver record cannot be rewritten");
  }
  const leftOn = driver.leftOn ? dateToBusinessDay(driver.leftOn) : null;
  if (
    span.startsOn < dateToBusinessDay(driver.joinedOn) ||
    (leftOn !== null && (span.endsOn === null || span.endsOn > leftOn))
  ) {
    throw invalidInput(
      "suspension.outsideRoster",
      "A suspension lies between the day the driver joined and the day they left",
    );
  }
}

function rethrowOverlap(error: unknown): never {
  rethrowPeriodOverlap(
    error,
    "driver_suspensions_do_not_overlap",
    "suspension.overlap",
    "That driver is already suspended over part of this period",
  );
}

function assertLive(row: { readonly voidedAt: Date | null }): void {
  assertPeriodLive(row, "suspension.voided", "This suspension was voided");
}

/** Suspends a driver from a day, open until it has a last day. */
export async function declareSuspension(
  input: SuspensionInput,
  actor: Actor,
  today: BusinessDay,
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  try {
    return await prisma.$transaction(async (tx) => {
      await assertFits(tx, { ...input, endsOn: input.endsOn ?? null }, today);
      const created = await createMasterData(tx, SUSPENSION, actor.id, () =>
        tx.driverSuspension.create({
          data: {
            driverId: input.driverId,
            startsOn: businessDayToDate(input.startsOn),
            endsOn: input.endsOn ? businessDayToDate(input.endsOn) : null,
            notes: input.notes ?? null,
            createdById: actor.id,
          },
        }),
      );
      return { id: created.id };
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/** Corrects a suspension in place, and says why. It stays with its driver. */
export async function correctSuspension(
  input: CorrectSuspensionInput,
  actor: Actor,
  today: BusinessDay,
): Promise<void> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.changeReason);
  const span = { startsOn: input.startsOn, endsOn: input.endsOn ?? null };
  await writeInPlace(input.id, { actorId: actor.id, reason }, today, true, () => ({
    span,
    data: {
      startsOn: businessDayToDate(span.startsOn),
      endsOn: span.endsOn ? businessDayToDate(span.endsOn) : null,
      notes: input.notes ?? null,
    },
  }));
}

/** Ends a suspension on its last day: the driver is back on duty the day after. */
export async function endSuspension(
  input: EndPeriodInput,
  actor: Actor,
  today: BusinessDay,
): Promise<void> {
  await assertFleetManager(actor);
  await writeInPlace(input.id, { actorId: actor.id, reason: null }, today, true, (before) => ({
    span: { startsOn: dateToBusinessDay(before.startsOn), endsOn: input.endsOn },
    data: { endsOn: businessDayToDate(input.endsOn) },
  }));
}

/** Voids a suspension declared by mistake: it never happened. */
export async function voidSuspension(
  input: { readonly id: string; readonly reason: string },
  actor: Actor,
  now: Date = new Date(),
): Promise<void> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  await prisma.$transaction(async (tx) => {
    await holdDriverOf(tx, input.id);
    await updateMasterData(
      tx,
      SUSPENSION,
      input.id,
      { actorId: actor.id, reason, action: "VOID" },
      async (before) => {
        assertLive(before);
        return tx.driverSuspension.update({
          where: { id: input.id },
          data: { voidedAt: now, voidedById: actor.id, voidReason: reason },
        });
      },
    );
  });
}

/**
 * Puts a suspension back as a change on its trail found it, for
 * `revertChange`: its days and whether it was voided. Its note is not written
 * back: the trail keeps only whether there was one. Recorded as a REVERT.
 */
export async function restoreSuspension({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const span = {
    startsOn: restoredDay(snapshot.startsOn),
    endsOn: restoredOptionalDay(snapshot.endsOn),
  };
  const voidedAt = typeof snapshot.voidedAt === "string" ? new Date(snapshot.voidedAt) : null;
  await writeInPlace(id, { actorId: actor.id, reason, action: "REVERT" }, today, false, () => ({
    span: voidedAt ? null : span,
    data: {
      startsOn: businessDayToDate(span.startsOn),
      endsOn: span.endsOn ? businessDayToDate(span.endsOn) : null,
      voidedAt,
      voidedById: voidedAt ? restoredOptionalText(snapshot.voidedById) : null,
      voidReason: voidedAt ? restoredOptionalText(snapshot.voidReason) : null,
    },
  }));
}

/**
 * The one body that changes a suspension in place: its driver held, then its
 * own row, the period it would become judged (unless it is being put back as
 * voided), written, and recorded.
 */
async function writeInPlace(
  id: string,
  change: { readonly actorId: string; readonly reason: string | null; readonly action?: "REVERT" },
  today: BusinessDay,
  mustBeLive: boolean,
  plan: (before: DriverSuspensionModel) => {
    readonly span: { readonly startsOn: BusinessDay; readonly endsOn: BusinessDay | null } | null;
    readonly data: Prisma.DriverSuspensionUpdateInput;
  },
): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await holdDriverOf(tx, id);
      await updateMasterData(tx, SUSPENSION, id, change, async (before) => {
        if (mustBeLive) assertLive(before);
        const { span, data } = plan(before);
        if (span) await assertFits(tx, { driverId: before.driverId, ...span }, today);
        return tx.driverSuspension.update({ where: { id }, data });
      });
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

async function holdDriverOf(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const row = await tx.driverSuspension.findUnique({ where: { id }, select: { driverId: true } });
  if (!row) throw notFound("suspension.one");
  await shareLockRow(tx, "drivers", row.driverId);
}

/**
 * Ends, on the day a driver leaves, every live suspension still running past
 * it. One that only starts after that day is refused rather than removed.
 */
export async function closeSuspensions(
  tx: Prisma.TransactionClient,
  driverId: string,
  lastDay: BusinessDay,
  actorId: string,
  reason: string,
): Promise<void> {
  const date = businessDayToDate(lastDay);
  const running = await tx.driverSuspension.findMany({
    where: { driverId, voidedAt: null, OR: [{ endsOn: null }, { endsOn: { gt: date } }] },
    select: { id: true },
  });
  for (const { id } of running) {
    await updateMasterData(tx, SUSPENSION, id, { actorId, reason }, async (suspension) => {
      if (suspension.startsOn > date) {
        throw invalidInput(
          "suspension.outsideRoster",
          "A suspension starts after the day the driver left",
        );
      }
      return tx.driverSuspension.update({ where: { id }, data: { endsOn: date } });
    });
  }
}

/**
 * Clears the notes of a driver's suspensions, with the rest of what
 * identifies them, when they are anonymised: why a person was kept off duty
 * is about that person. The trail already kept only whether there was one.
 */
export async function eraseSuspensionNotes(
  tx: Prisma.TransactionClient,
  driverId: string,
): Promise<void> {
  await tx.driverSuspension.updateMany({
    where: { driverId, notes: { not: null } },
    data: { notes: null },
  });
}

const SUSPENSION: MasterData<DriverSuspensionModel> = {
  table: "driver_suspensions",
  entityType: "DriverSuspension",
  missing: "suspension.one",
  find: (tx, id) => tx.driverSuspension.findUnique({ where: { id } }),
};
