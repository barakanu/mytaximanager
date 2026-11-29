import type { Prisma } from "@mtm/database";
import { type BusinessDay, businessDayToDate } from "@mtm/domain";
import { createMasterData, updateMasterData } from "./master-data";
import { TASK, TASK_SELECT, type TaskRecord, toTaskView } from "./tasks";

/**
 * The tasks a fact opens rather than a person: the renewal the worker opens
 * for a paper about to run out, and the follow-up an immobilisation opens
 * when its form's box was left ticked — each in the caller's transaction, so
 * the fact and its task are written together or not at all, and each named
 * by what it follows up, once (the unique indexes on `paperId`,
 * `driverPaperId` and `standDownId`).
 */

/**
 * Opens a task the application decided on, in the caller's transaction: no
 * author, marked `automatic`, and a creation on the trail that names no
 * actor. The worker's renewal of a paper is the one such task today.
 */
export async function openAutomaticTask(
  tx: Prisma.TransactionClient,
  input: {
    readonly title: string;
    readonly dueOn: BusinessDay;
    readonly motorcycleId?: string;
    readonly driverId?: string;
    readonly paperId?: string;
    readonly driverPaperId?: string;
  },
): Promise<TaskRecord> {
  const created = await createMasterData(tx, TASK, null, () =>
    tx.task.create({
      data: {
        title: input.title,
        dueOn: businessDayToDate(input.dueOn),
        automatic: true,
        ...(input.motorcycleId ? { motorcycleId: input.motorcycleId } : {}),
        ...(input.driverId ? { driverId: input.driverId } : {}),
        ...(input.paperId ? { paperId: input.paperId } : {}),
        ...(input.driverPaperId ? { driverPaperId: input.driverPaperId } : {}),
      },
      select: TASK_SELECT,
    }),
  );
  return toTaskView(created);
}

/**
 * Opens, in the caller's transaction, the task that follows an immobilisation
 * up — "Réparer la moto 3" — for its motorcycle, with no due day and nothing
 * recurring: the declaration's consequence, proposed on its form and kept
 * when the manager left it ticked. One per immobilisation (the unique index).
 */
export async function openStandDownTask(
  tx: Prisma.TransactionClient,
  input: { readonly title: string; readonly motorcycleId: string; readonly standDownId: string },
  actorId: string,
): Promise<TaskRecord> {
  const created = await createMasterData(tx, TASK, actorId, () =>
    tx.task.create({
      data: {
        title: input.title,
        motorcycleId: input.motorcycleId,
        standDownId: input.standDownId,
        createdById: actorId,
      },
      select: TASK_SELECT,
    }),
  );
  return toTaskView(created);
}

/**
 * Marks done, in the caller's transaction, the open task that follows an
 * immobilisation up.
 *
 * Coming back is a fact, so `reason` is null. Voiding the immobilisation is
 * not: the task named work that never existed, and the void's own reason is
 * what the trail records. Nothing when there is no task, or it is done
 * already — a completion the manager made is not rewritten. Answers with
 * whether one was marked.
 */
export async function completeStandDownTask(
  tx: Prisma.TransactionClient,
  standDownId: string,
  actorId: string,
  now: Date,
  reason: string | null = null,
): Promise<boolean> {
  const task = await tx.task.findUnique({ where: { standDownId }, select: { id: true } });
  if (!task) return false;
  let marked = false;
  await updateMasterData(tx, TASK, task.id, { actorId, reason }, async (before) => {
    if (before.status === "DONE") return null;
    marked = true;
    return tx.task.update({
      where: { id: task.id },
      data: { status: "DONE", completedAt: now, completedById: actorId },
      select: TASK_SELECT,
    });
  });
  return marked;
}
