import { prisma, type Prisma } from "@mtm/database";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { deleteObject, isStorageConfigured } from "@mtm/platform/storage";

/**
 * Objects in storage that nothing references any more, until they are gone.
 *
 * Deleting a row and then its object is two systems, and the second one may be
 * down. The old sequence — delete the row, try the object three times, log —
 * left a licence scan in the bucket for ever whenever the store blinked at the
 * wrong moment, with no row pointing at it and nobody told.
 *
 * So the intent is written first, as a row in `pending_object_deletions`, in
 * the same transaction that drops the last reference: either both happen or
 * neither does. The deletion is attempted as soon as that transaction commits;
 * whatever fails stays queued with a backoff, and the worker's
 * `purge-object-deletions` job drains the queue until the store confirms.
 */

type ObjectDeletionReason =
  | "ATTACHMENT_REMOVED"
  | "UPLOAD_EXPIRED"
  | "UPLOAD_REJECTED"
  /** An upload whose object was copied to the key its attachment records. */
  | "UPLOAD_CONSUMED";

export interface ObjectToDelete {
  readonly objectKey: string;
  /** The bucket the object was recorded in; omitted for the configured one. */
  readonly bucket?: string | null;
  readonly reason: ObjectDeletionReason;
}

/** Deletes one object or throws. */
export type ObjectRemover = (objectKey: string, bucket: string | undefined) => Promise<void>;

const storageRemover: ObjectRemover = (objectKey, bucket) =>
  deleteObject(objectKey, bucket ? { bucket } : {});

let override: ObjectRemover | null = null;

/**
 * Replaces the object store for the suite, or restores it with `null`.
 *
 * Module state, so a file that sets it must clear it: the services suite
 * shares one module graph across files.
 */
export function useObjectRemoverForTests(remover: ObjectRemover | null): void {
  override = remover;
}

/** Null when there is no store to delete from, which is not a failure. */
function currentRemover(): ObjectRemover | null {
  if (override) return override;
  return isStorageConfigured() ? storageRemover : null;
}

/**
 * Refusals after which a deletion is escalated rather than quietly retried.
 *
 * With the backoff below, the eighth refusal comes about twenty-one hours after
 * the first: long enough that no store outage explains it, soon enough that a
 * document which was meant to be erased has not sat in the bucket for a week.
 */
export const OBJECT_DELETION_ESCALATION_ATTEMPTS = 8;

/** First retry after five minutes, doubling, never more than twelve hours apart. */
export function objectDeletionRetryDelayMs(attempts: number): number {
  const minutes = 5 * 2 ** Math.max(0, attempts - 1);
  return Math.min(minutes, 12 * 60) * 60_000;
}

/**
 * Records that these objects must go. Call inside the transaction that removes
 * the last row referring to them.
 *
 * A key already queued is left as it is — including its backoff — rather than
 * reset: queuing it twice does not make the store any more likely to answer.
 */
export async function queueObjectDeletions(
  tx: Prisma.TransactionClient,
  objects: readonly ObjectToDelete[],
): Promise<void> {
  if (objects.length === 0) return;
  await tx.pendingObjectDeletion.createMany({
    data: objects.map((object) => ({
      objectKey: object.objectKey,
      bucket: object.bucket ?? null,
      reason: object.reason,
    })),
    skipDuplicates: true,
  });
}

export interface ObjectDeletionTally {
  readonly deleted: number;
  readonly deferred: number;
}

interface QueuedObject {
  readonly objectKey: string;
  readonly bucket: string | null;
  readonly reason: string;
  readonly attempts: number;
}

/** Tries one queued object: gone and dequeued, or left with a later attempt. */
async function attempt(remover: ObjectRemover, row: QueuedObject, now: Date): Promise<boolean> {
  try {
    await remover(row.objectKey, row.bucket ?? undefined);
  } catch (error) {
    const attempts = row.attempts + 1;
    await prisma.pendingObjectDeletion.updateMany({
      where: { objectKey: row.objectKey },
      data: {
        attempts,
        nextAttemptAt: new Date(now.getTime() + objectDeletionRetryDelayMs(attempts)),
        lastError: errorName(error),
      },
    });
    const refusal = {
      // Dated and random by construction: says where, never who.
      key: row.objectKey,
      reason: row.reason,
      attempts,
      error: errorName(error),
    };
    // One more try ahead of it is a warning; one that has run out of patience
    // is a fault somebody has to go and look at, and it is written to the
    // stream that says so.
    if (attempts >= OBJECT_DELETION_ESCALATION_ATTEMPTS) {
      log("error", "storage.delete.stuck", refusal);
    } else {
      log("warn", "storage.delete.deferred", refusal);
    }
    return false;
  }
  // `deleteMany`, not `delete`: the worker and a request may both have got here.
  await prisma.pendingObjectDeletion.deleteMany({ where: { objectKey: row.objectKey } });
  return true;
}

/**
 * Deletes objects just queued, right after the transaction that queued them.
 *
 * Never throws. The reference is already gone and committed, so the request
 * that removed it has succeeded; anything this cannot finish stays queued for
 * the worker, which is the whole point of queuing it.
 */
export async function deleteQueuedObjects(
  objectKeys: readonly string[],
  now: Date = new Date(),
): Promise<ObjectDeletionTally> {
  const remover = currentRemover();
  if (objectKeys.length === 0 || !remover) return { deleted: 0, deferred: objectKeys.length };

  let deleted = 0;
  let deferred = 0;
  try {
    const rows = await prisma.pendingObjectDeletion.findMany({
      where: { objectKey: { in: [...objectKeys] } },
      select: { objectKey: true, bucket: true, reason: true, attempts: true },
    });
    for (const row of rows) {
      if (await attempt(remover, row, now)) deleted += 1;
      else deferred += 1;
    }
  } catch (error) {
    log("error", "storage.delete.queueUnreadable", { error: errorName(error) });
    return { deleted, deferred: objectKeys.length - deleted };
  }
  return { deleted, deferred };
}

export interface ObjectDeletionDrain {
  readonly deleted: number;
  readonly deferred: number;
  /** Still queued after this pass, whether or not they were due. */
  readonly remaining: number;
  /** Queued deletions refused at least `OBJECT_DELETION_ESCALATION_ATTEMPTS` times. */
  readonly stuck: number;
  /** Set when the pass did nothing because there is no store to delete from. */
  readonly skipped?: "storage-not-configured";
}

/** A store that refused this many in a row is down; the rest can wait. */
const GIVE_UP_AFTER_CONSECUTIVE_FAILURES = 3;
const DRAIN_BATCH = 100;

/**
 * Retries every queued deletion whose backoff has elapsed.
 *
 * Never throws for a refusal: each one is recorded on its own row, with the
 * error and the next attempt. Whether the pass as a whole is a failure — the
 * store refused everything it was asked, or a deletion is stuck — is for the
 * caller to decide with `assertObjectDeletionsDraining`, so a job can fail, be
 * retried and be reported. Stops early when the store is plainly down, so an
 * outage does not burn a retry on every queued object at once.
 */
export async function retryPendingObjectDeletions(
  now: Date = new Date(),
): Promise<ObjectDeletionDrain> {
  const remover = currentRemover();
  if (!remover) {
    return {
      deleted: 0,
      deferred: 0,
      remaining: await prisma.pendingObjectDeletion.count(),
      stuck: await stuckObjectDeletions(),
      skipped: "storage-not-configured",
    };
  }

  let deleted = 0;
  let deferred = 0;
  let consecutiveFailures = 0;

  drain: for (;;) {
    const due = await prisma.pendingObjectDeletion.findMany({
      where: { nextAttemptAt: { lte: now } },
      orderBy: [{ nextAttemptAt: "asc" }, { objectKey: "asc" }],
      take: DRAIN_BATCH,
      select: { objectKey: true, bucket: true, reason: true, attempts: true },
    });
    for (const row of due) {
      if (await attempt(remover, row, now)) {
        deleted += 1;
        consecutiveFailures = 0;
      } else {
        deferred += 1;
        consecutiveFailures += 1;
        if (consecutiveFailures >= GIVE_UP_AFTER_CONSECUTIVE_FAILURES) break drain;
      }
    }
    // A failed row moves past `now`, a deleted one is gone: a full batch means
    // there may be more due, anything less means there is not.
    if (due.length < DRAIN_BATCH) break;
  }

  return {
    deleted,
    deferred,
    remaining: await prisma.pendingObjectDeletion.count(),
    stuck: await stuckObjectDeletions(),
  };
}

/** Queued deletions the store has refused often enough to need a person. */
export async function stuckObjectDeletions(): Promise<number> {
  return prisma.pendingObjectDeletion.count({
    where: { attempts: { gte: OBJECT_DELETION_ESCALATION_ATTEMPTS } },
  });
}

/** Thrown by a drain that did not do its work; carries the tally as `outcome`. */
export class ObjectDeletionsFailing extends Error {
  readonly outcome: ObjectDeletionDrain;
  constructor(outcome: ObjectDeletionDrain) {
    super("Queued object deletions are not draining");
    this.name = "ObjectDeletionsFailing";
    this.outcome = outcome;
  }
}

/**
 * Turns a drain that did not work into a failure.
 *
 * For the worker's job: a pass where the store refused every deletion it tried,
 * or that leaves a deletion stuck, throws — so the scheduler records it,
 * retries it and reports it, instead of logging "done" over a bucket that is
 * still holding documents it was told to erase.
 */
export function assertObjectDeletionsDraining(drain: ObjectDeletionDrain): ObjectDeletionDrain {
  const refusedEverything = drain.deferred > 0 && drain.deleted === 0;
  if (refusedEverything || drain.stuck > 0) throw new ObjectDeletionsFailing(drain);
  return drain;
}
