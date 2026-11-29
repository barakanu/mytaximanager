import { type MotorcycleStandDownModel, type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, addDays, businessDayToDate, dateToBusinessDay } from "@mtm/domain";
import { invalidInput, notFound } from "@mtm/domain/errors";
import type {
  CorrectStandDownInput,
  ReturnToServiceInput,
  StandDownInput,
} from "@mtm/domain/validation";
import { requireChangeReason, systemReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredDay,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow, shareLockRow } from "../shared/locks";
import { assertNotInTheFuture } from "../shared/terms";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { completeStandDownTask, openStandDownTask } from "./follow-up-tasks";
import { assertPeriodCalendar, assertPeriodLive, rethrowPeriodOverlap } from "./period-calendar";

/**
 * A motorcycle off the road over a period: at the garage, waiting for its
 * papers, after an accident.
 *
 * Declared once, and every screen follows it: the day's page stops asking,
 * the evening reminder stops naming it, the reports take its days out of the
 * target under its reason (`expectationOf`). Declared from a day that has
 * happened, backdated if need be; ended by its last day; corrected in place
 * with a reason; voided, with its author and why, when it was declared by
 * mistake. Never deleted.
 *
 * A period lies inside the motorcycle's time in the fleet: not before it was
 * bought, and ended by the day it left. Two live periods of one motorcycle
 * never overlap — the database refuses it, and the refusal is translated.
 */

/** A period as it may stand, judged against its motorcycle. */
interface Span {
  readonly motorcycleId: string;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
}

/**
 * Whether this period may stand on the books.
 *
 * Its days have happened, its last one is not before its first, and it lies
 * inside the motorcycle's time in the fleet: from the day it was bought — a
 * motorcycle waiting for its papers before its first day on the road is off
 * the road too — to the day it left, which ends any period still running.
 * The motorcycle's row is held shared, so an edit of its dates waits for this
 * write, and a write after that edit reads the dates it wrote.
 */
async function assertFits(
  tx: Prisma.TransactionClient,
  span: Span,
  today: BusinessDay,
): Promise<void> {
  await assertPeriodCalendar(tx, span, today, "A stand-down cannot end before it starts");
  await shareLockRow(tx, "motorcycles", span.motorcycleId);
  const motorcycle = await tx.motorcycle.findUnique({
    where: { id: span.motorcycleId },
    select: { number: true, acquiredOn: true, leftServiceOn: true },
  });
  if (!motorcycle) throw notFound("motorcycle.one");
  const acquiredOn = dateToBusinessDay(motorcycle.acquiredOn);
  const leftOn = motorcycle.leftServiceOn ? dateToBusinessDay(motorcycle.leftServiceOn) : null;
  if (
    span.startsOn < acquiredOn ||
    (leftOn !== null && (span.endsOn === null || span.endsOn > leftOn))
  ) {
    throw invalidInput(
      "standDown.outsideFleet",
      "A stand-down lies between the day the motorcycle was bought and the day it left",
      { number: motorcycle.number },
    );
  }
}

function rethrowOverlap(error: unknown): never {
  rethrowPeriodOverlap(
    error,
    "motorcycle_stand_downs_do_not_overlap",
    "standDown.overlap",
    "That motorcycle is already off the road over part of this period",
  );
}

function assertLive(row: { readonly voidedAt: Date | null }): void {
  assertPeriodLive(row, "standDown.voided", "This stand-down was voided");
}

/**
 * Declares a motorcycle off the road from a day, open until it has a last
 * day — and, when the form's box was left ticked, opens the task that follows
 * it up in the same transaction (`taskTitle`): both, or neither.
 */
export async function declareStandDown(
  input: StandDownInput,
  actor: Actor,
  today: BusinessDay,
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  try {
    return await prisma.$transaction(async (tx) => {
      await assertFits(tx, { ...input, endsOn: input.endsOn ?? null }, today);
      const created = await createMasterData(tx, STAND_DOWN, actor.id, () =>
        tx.motorcycleStandDown.create({
          data: {
            motorcycleId: input.motorcycleId,
            startsOn: businessDayToDate(input.startsOn),
            endsOn: input.endsOn ? businessDayToDate(input.endsOn) : null,
            reason: input.reason,
            notes: input.notes ?? null,
            createdById: actor.id,
          },
        }),
      );
      if (input.taskTitle) {
        await openStandDownTask(
          tx,
          { title: input.taskTitle, motorcycleId: input.motorcycleId, standDownId: created.id },
          actor.id,
        );
      }
      return { id: created.id };
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/** What returning a motorcycle to service did, for the screen that offers what comes next. */
export interface ReturnToService {
  /** The stand-down turned out never to have begun: it was voided rather than ended. */
  readonly voided: boolean;
  /** Its follow-up task was marked done with it. */
  readonly taskDone: boolean;
}

/**
 * A motorcycle back on the road from `backOn`, the first day it rode again:
 * its stand-down ends the day before, and the task that followed it up is
 * marked done in the same transaction when the manager left that ticked.
 *
 * Back on the stand-down's own first day, it never began — the day it was
 * declared from, the motorcycle worked — and it is voided instead, with the
 * application's reason (`system:rodeOnItsFirstDay`), so no day of it remains
 * on anyone's calendar. Back before that day is refused.
 */
export async function returnToService(
  input: ReturnToServiceInput,
  actor: Actor,
  today: BusinessDay,
  now: Date = new Date(),
): Promise<ReturnToService> {
  await assertFleetManager(actor);
  assertNotInTheFuture(input.backOn, today, "backOn");
  const { id } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      // The order every writer keeps: the motorcycle, then this row — taken
      // here, before reading what decides between an end and a void.
      await holdMotorcycleOf(tx, id);
      await lockRow(tx, "motorcycle_stand_downs", id);
      const row = await tx.motorcycleStandDown.findUnique({ where: { id } });
      if (!row) throw notFound("standDown.one");
      assertLive(row);
      const startsOn = dateToBusinessDay(row.startsOn);
      if (input.backOn < startsOn) {
        throw invalidInput(
          "standDown.backBeforeStart",
          "A motorcycle cannot be back before its stand-down began",
          { field: "backOn" },
        );
      }
      const voided = input.backOn === startsOn;
      if (voided) {
        const reason = systemReason("rodeOnItsFirstDay");
        await updateMasterData(
          tx,
          STAND_DOWN,
          id,
          { actorId: actor.id, reason, action: "VOID" },
          () =>
            tx.motorcycleStandDown.update({
              where: { id },
              data: { voidedAt: now, voidedById: actor.id, voidReason: reason },
            }),
        );
      } else {
        const endsOn = addDays(input.backOn, -1);
        await updateMasterData(
          tx,
          STAND_DOWN,
          id,
          { actorId: actor.id, reason: null },
          async () => {
            await assertFits(tx, { motorcycleId: row.motorcycleId, startsOn, endsOn }, today);
            return tx.motorcycleStandDown.update({
              where: { id },
              data: { endsOn: businessDayToDate(endsOn) },
            });
          },
        );
      }
      const taskDone = input.completeTask
        ? await completeStandDownTask(tx, id, actor.id, now)
        : false;
      return { voided, taskDone };
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/**
 * Corrects a stand-down in place: its days, its reason, its note, and why it
 * changes. It stays with its motorcycle.
 */
export async function correctStandDown(
  input: CorrectStandDownInput,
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
      reason: input.reason,
      notes: input.notes ?? null,
    },
  }));
}

/** What voiding an immobilisation did to the task that followed it up. */
export interface StandDownVoided {
  /** Its open follow-up was marked done. A task already done, or none, is not. */
  readonly taskClosed: boolean;
}

/**
 * Voids a stand-down declared by mistake — or one that turned out never to
 * have begun, when the motorcycle worked the day it started. It never
 * happened: every screen reads the days as if it had not been declared.
 *
 * The task opened because of it is marked done in the same transaction, with
 * the same reason: a list of work must not keep naming a repair that the
 * books say never happened. Bills already recorded stay. They are cash that
 * left, corrected from their own pages, and restoring the immobilisation
 * does not reopen the task — that completion has a trail of its own.
 */
export async function voidStandDown(
  input: { readonly id: string; readonly reason: string },
  actor: Actor,
  now: Date = new Date(),
): Promise<StandDownVoided> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  return prisma.$transaction(async (tx) => {
    await holdMotorcycleOf(tx, input.id);
    await updateMasterData(
      tx,
      STAND_DOWN,
      input.id,
      { actorId: actor.id, reason, action: "VOID" },
      async (before) => {
        assertLive(before);
        return tx.motorcycleStandDown.update({
          where: { id: input.id },
          data: { voidedAt: now, voidedById: actor.id, voidReason: reason },
        });
      },
    );
    const taskClosed = await completeStandDownTask(tx, input.id, actor.id, now, reason);
    return { taskClosed };
  });
}

/**
 * Puts a stand-down back as a change on its trail found it, for
 * `revertChange`: its days, reason and note, and whether it was voided. A
 * live one put back meets the same checks as a declaration. Its motorcycle
 * is not written back: a stand-down stays with the one it was declared for.
 * Recorded as a REVERT.
 */
export async function restoreStandDown({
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
    // A voided period is on nobody's calendar: put back as voided, it need
    // not fit one.
    span: voidedAt ? null : span,
    data: {
      startsOn: businessDayToDate(span.startsOn),
      endsOn: span.endsOn ? businessDayToDate(span.endsOn) : null,
      reason: restoredText(snapshot.reason),
      notes: restoredOptionalText(snapshot.notes),
      voidedAt,
      voidedById: voidedAt ? restoredOptionalText(snapshot.voidedById) : null,
      voidReason: voidedAt ? restoredOptionalText(snapshot.voidReason) : null,
    },
  }));
}

/**
 * The one body that changes a stand-down in place: its motorcycle held, then
 * its own row, the period it would become judged (unless it is put back as
 * voided), written, and recorded. A correction and an end need a live one; a
 * restore may bring a voided one back.
 */
async function writeInPlace(
  id: string,
  change: { readonly actorId: string; readonly reason: string | null; readonly action?: "REVERT" },
  today: BusinessDay,
  mustBeLive: boolean,
  plan: (before: MotorcycleStandDownModel) => {
    readonly span: { readonly startsOn: BusinessDay; readonly endsOn: BusinessDay | null } | null;
    readonly data: Prisma.MotorcycleStandDownUpdateInput;
  },
): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await holdMotorcycleOf(tx, id);
      await updateMasterData(tx, STAND_DOWN, id, change, async (before) => {
        if (mustBeLive) assertLive(before);
        const { span, data } = plan(before);
        if (span) await assertFits(tx, { motorcycleId: before.motorcycleId, ...span }, today);
        return tx.motorcycleStandDown.update({ where: { id }, data });
      });
    });
  } catch (error) {
    rethrowOverlap(error);
  }
}

/**
 * Holds, shared, the motorcycle of the stand-down `id` names before its own
 * row is taken: the order every writer keeps (`shared/locks.ts`).
 */
async function holdMotorcycleOf(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const row = await tx.motorcycleStandDown.findUnique({
    where: { id },
    select: { motorcycleId: true },
  });
  if (!row) throw notFound("standDown.one");
  await shareLockRow(tx, "motorcycles", row.motorcycleId);
}

/**
 * Ends, on the day a motorcycle leaves the fleet, every live stand-down still
 * running past it: a motorcycle that is gone is off the road for good, not at
 * the garage. One that only starts after that day is refused rather than
 * silently removed.
 */
export async function closeStandDowns(
  tx: Prisma.TransactionClient,
  motorcycleId: string,
  lastDay: BusinessDay,
  actorId: string,
  reason: string,
): Promise<void> {
  const date = businessDayToDate(lastDay);
  const running = await tx.motorcycleStandDown.findMany({
    where: { motorcycleId, voidedAt: null, OR: [{ endsOn: null }, { endsOn: { gt: date } }] },
    select: { id: true },
  });
  for (const { id } of running) {
    await updateMasterData(tx, STAND_DOWN, id, { actorId, reason }, async (standDown) => {
      if (standDown.startsOn > date) {
        throw invalidInput(
          "standDown.outsideFleet",
          "A stand-down starts after the day the motorcycle left",
        );
      }
      return tx.motorcycleStandDown.update({ where: { id }, data: { endsOn: date } });
    });
  }
}

const STAND_DOWN: MasterData<MotorcycleStandDownModel> = {
  table: "motorcycle_stand_downs",
  entityType: "MotorcycleStandDown",
  missing: "standDown.one",
  find: (tx, id) => tx.motorcycleStandDown.findUnique({ where: { id } }),
};
