import { type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type TaskRecurrence,
  type TaskStatus,
  businessDayToDate,
  dateToBusinessDay,
  nextDueOnAfter,
  todayIn,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import type { TaskInput, TaskUpdateInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { operatingTerms } from "../shared/terms";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { assertRecordsExist } from "./references";

/**
 * The fleet's to-do list: what has to be done, for which motorcycle or driver,
 * by when, and whether it comes round again.
 *
 * Not a money document — nothing here reaches the journal — and not a dated
 * fact either: a due day is a plan, so `assertNotInTheFuture` is not asked.
 * Nothing is deleted. A task is marked done, and a task made by mistake is
 * marked done too; the trail says who did what, and a done task can be
 * reopened. A recurring task done spawns its next occurrence in the same
 * transaction, once: reopening and completing it again finds the occurrence
 * already there rather than making a second one.
 */

interface TaskParty {
  readonly id: string;
  readonly name: string;
}

export interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly notes: string | null;
  readonly motorcycle: { readonly id: string; readonly number: number } | null;
  readonly driver: TaskParty | null;
  readonly dueOn: BusinessDay | null;
  readonly recurrence: TaskRecurrence;
  readonly status: TaskStatus;
  readonly completedAt: Date | null;
  readonly completedBy: TaskParty | null;
  readonly createdBy: TaskParty | null;
  /** The recurring task this one is the next occurrence of. */
  readonly previousId: string | null;
  /** The occurrence spawned when this one was done. */
  readonly nextId: string | null;
  /** The paper this task renews, when the worker opened it for one. */
  readonly paperId: string | null;
  /** The driver paper this task renews, when the worker opened it for one. */
  readonly driverPaperId: string | null;
  /** The immobilisation this task follows up, when it was opened with one. */
  readonly standDownId: string | null;
  /** Opened by the application, not a person: the screens say so. */
  readonly automatic: boolean;
  readonly createdAt: Date;
}

export const TASK_SELECT = {
  id: true,
  title: true,
  notes: true,
  motorcycleId: true,
  driverId: true,
  motorcycle: { select: { id: true, number: true } },
  driver: { select: { id: true, name: true } },
  dueOn: true,
  recurrence: true,
  status: true,
  completedAt: true,
  completedById: true,
  completedBy: { select: { id: true, name: true } },
  createdById: true,
  createdBy: { select: { id: true, name: true } },
  previousId: true,
  next: { select: { id: true }, orderBy: { createdAt: "asc" }, take: 1 },
  paperId: true,
  driverPaperId: true,
  standDownId: true,
  automatic: true,
  createdAt: true,
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

export function toTaskView(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    motorcycle: row.motorcycle,
    driver: row.driver,
    dueOn: row.dueOn ? dateToBusinessDay(row.dueOn) : null,
    recurrence: row.recurrence as TaskRecurrence,
    status: row.status as TaskStatus,
    completedAt: row.completedAt,
    completedBy: row.completedBy,
    createdBy: row.createdBy,
    previousId: row.previousId,
    nextId: row.next[0]?.id ?? null,
    paperId: row.paperId,
    driverPaperId: row.driverPaperId,
    standDownId: row.standDownId,
    automatic: row.automatic,
    createdAt: row.createdAt,
  };
}

/** The task as master data: corrected in place, on the trail. */
export const TASK: MasterData<TaskRow> = {
  table: "tasks",
  entityType: "Task",
  missing: "task.one",
  find: (tx, id) => tx.task.findUnique({ where: { id }, select: TASK_SELECT }),
};

/**
 * Open tasks in the order they need doing: the latest first, then by due day,
 * those with no day at the end. Done tasks come most recently done first.
 */
export function orderFor(status: TaskStatus | undefined): Prisma.TaskOrderByWithRelationInput[] {
  if (status === "DONE") return [{ completedAt: "desc" }, { id: "desc" }];
  return [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }];
}

export interface TaskListOptions {
  readonly status?: TaskStatus;
  readonly motorcycleId?: string | undefined;
  readonly driverId?: string | undefined;
  /** How many to read, at most: the list only grows. */
  readonly limit: number;
}

export async function listTasks(options: TaskListOptions): Promise<TaskRecord[]> {
  const rows = await prisma.task.findMany({
    where: {
      ...(options.status ? { status: options.status } : {}),
      ...(options.motorcycleId ? { motorcycleId: options.motorcycleId } : {}),
      ...(options.driverId ? { driverId: options.driverId } : {}),
    },
    orderBy: orderFor(options.status),
    take: options.limit,
    select: TASK_SELECT,
  });
  return rows.map(toTaskView);
}

/**
 * The tasks done, most recent first, and how many there are in all.
 *
 * Bounded: an archive that grows with the operation is read on a list screen,
 * and a reader who asks for the whole of it asks for a larger bound.
 */
export async function taskHistory(
  limit: number,
  filter: Pick<TaskListOptions, "motorcycleId" | "driverId"> = {},
): Promise<{ tasks: TaskRecord[]; total: number }> {
  const where = {
    status: "DONE" as const,
    ...(filter.motorcycleId ? { motorcycleId: filter.motorcycleId } : {}),
    ...(filter.driverId ? { driverId: filter.driverId } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: orderFor("DONE"),
      take: limit,
      select: TASK_SELECT,
    }),
    prisma.task.count({ where }),
  ]);
  return { tasks: rows.map(toTaskView), total };
}

export async function getTask(id: string): Promise<TaskRecord> {
  const row = await prisma.task.findUnique({ where: { id }, select: TASK_SELECT });
  if (!row) throw notFound("task.one");
  return toTaskView(row);
}

function dataOf(input: TaskInput) {
  return {
    title: input.title,
    notes: input.notes ?? null,
    motorcycleId: input.motorcycleId ?? null,
    driverId: input.driverId ?? null,
    dueOn: input.dueOn ? businessDayToDate(input.dueOn) : null,
    recurrence: input.recurrence,
  };
}

/** Puts something to be done on the list. Only the manager on the ground writes it. */
export async function createTask(input: TaskInput, actor: Actor): Promise<TaskRecord> {
  await assertFleetManager(actor);
  return prisma.$transaction(async (tx) => {
    await assertRecordsExist(tx, input);
    const created = await createMasterData(tx, TASK, actor.id, () =>
      tx.task.create({ data: { ...dataOf(input), createdById: actor.id }, select: TASK_SELECT }),
    );
    return toTaskView(created);
  });
}

/**
 * Corrects what a task says: its title, its notes, its day, how it recurs and
 * what it is about. A correction of the record, so it says why, like every
 * other master-data update.
 */
export async function updateTask(input: TaskUpdateInput, actor: Actor): Promise<TaskRecord> {
  await assertFleetManager(actor);
  const { id, reason, ...fields } = input;
  const change = { actorId: actor.id, reason: requireChangeReason(reason) };
  return prisma.$transaction(async (tx) => {
    const after = await updateMasterData(tx, TASK, id, change, async () => {
      await assertRecordsExist(tx, fields);
      return tx.task.update({ where: { id }, data: dataOf(fields), select: TASK_SELECT });
    });
    return toTaskView(after);
  });
}

/**
 * Marks a task done at the instant `now`, and puts the next occurrence of a
 * recurring one on the list — the first one after the day `now` falls on, so a
 * task done late does not come back already late.
 *
 * "Done" is a fact about the world, not a correction of the record: no reason
 * is asked and none is written, unlike an edit. The trail still says who and
 * when. Done twice — a stale page, a double tap — the second call changes
 * nothing and answers with the occurrence the first one made: the row lock
 * makes the second tap wait, then find the task done.
 */
export async function completeTask(
  id: string,
  actor: Actor,
  now: Date,
): Promise<{ task: TaskRecord; next: TaskRecord | null }> {
  await assertFleetManager(actor);
  const today = todayIn(await operatingTerms(), now);
  return prisma.$transaction(async (tx) => {
    const change = { actorId: actor.id, reason: null };
    const done = await updateMasterData(tx, TASK, id, change, async (before) => {
      if (before.status === "DONE") return null;
      return tx.task.update({
        where: { id },
        data: { status: "DONE", completedAt: now, completedById: actor.id },
        select: TASK_SELECT,
      });
    });
    const existingNext = done.next[0]
      ? await tx.task.findUnique({ where: { id: done.next[0].id }, select: TASK_SELECT })
      : null;

    let next = existingNext;
    if (!next && done.recurrence !== "NONE" && done.dueOn) {
      const dueOn = nextDueOnAfter(
        dateToBusinessDay(done.dueOn),
        done.recurrence as TaskRecurrence,
        today,
      );
      next = await createMasterData(tx, TASK, actor.id, () =>
        tx.task.create({
          data: {
            title: done.title,
            notes: done.notes,
            motorcycleId: done.motorcycleId,
            driverId: done.driverId,
            dueOn: businessDayToDate(dueOn),
            recurrence: done.recurrence,
            previousId: done.id,
            createdById: actor.id,
          },
          select: TASK_SELECT,
        }),
      );
    }
    // `done` was read before its occurrence existed; the record names it.
    return {
      task: { ...toTaskView(done), nextId: next?.id ?? null },
      next: next ? toTaskView(next) : null,
    };
  });
}

/**
 * Puts a done task back on the list.
 *
 * The occurrence its completion spawned is left alone: it is a task of its
 * own by now, possibly edited, and the screen says it exists. Reopened and
 * done again, the task finds it rather than spawning a second one.
 */
export async function reopenTask(id: string, actor: Actor): Promise<TaskRecord> {
  await assertFleetManager(actor);
  return prisma.$transaction(async (tx) => {
    const change = { actorId: actor.id, reason: null };
    const after = await updateMasterData(tx, TASK, id, change, async (before) => {
      if (before.status === "OPEN") return null;
      return tx.task.update({
        where: { id },
        data: { status: "OPEN", completedAt: null, completedById: null },
        select: TASK_SELECT,
      });
    });
    return toTaskView(after);
  });
}

/**
 * Puts a task back as a change on its trail found it, for `revertChange`:
 * everything its edits, its completion and its reopening move. The link to
 * the task it follows (`previousId`) is set at creation and never changes.
 * Recorded as a REVERT. A due day is a plan, so no calendar is asked.
 */
export async function restoreTask({ id, snapshot, reason, actor }: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const dueOn = restoredOptionalDay(snapshot.dueOn);
  const completedAt =
    typeof snapshot.completedAt === "string" ? new Date(snapshot.completedAt) : null;
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  await prisma.$transaction(async (tx) => {
    const fields = {
      motorcycleId: restoredOptionalText(snapshot.motorcycleId),
      driverId: restoredOptionalText(snapshot.driverId),
    };
    await updateMasterData(tx, TASK, id, change, async () => {
      await assertRecordsExist(tx, fields);
      return tx.task.update({
        where: { id },
        data: {
          ...fields,
          title: restoredText(snapshot.title),
          notes: restoredOptionalText(snapshot.notes),
          dueOn: dueOn ? businessDayToDate(dueOn) : null,
          recurrence: restoredText(snapshot.recurrence),
          status: restoredText(snapshot.status),
          completedAt,
          completedById: completedAt ? restoredOptionalText(snapshot.completedById) : null,
        },
        select: TASK_SELECT,
      });
    });
  });
}

/**
 * Closes, in the caller's transaction, the open tasks named of the one
 * motorcycle or driver given — a leaving's consequence: done by whoever
 * declared it, with their reason, as an UPDATE reopening undoes. A recurring
 * one does not come round again; one done already, or about another, is left.
 */
export async function closeTasksOf(
  tx: Prisma.TransactionClient,
  about: { readonly motorcycleId: string } | { readonly driverId: string },
  taskIds: readonly string[],
  change: { readonly actorId: string; readonly reason: string; readonly now: Date },
): Promise<void> {
  for (const id of taskIds) {
    await updateMasterData(tx, TASK, id, change, async (before) => {
      const concerned =
        "motorcycleId" in about
          ? before.motorcycleId === about.motorcycleId
          : before.driverId === about.driverId;
      if (before.status === "DONE" || !concerned) return null;
      return tx.task.update({
        where: { id },
        data: { status: "DONE", completedAt: change.now, completedById: change.actorId },
        select: TASK_SELECT,
      });
    });
  }
}
