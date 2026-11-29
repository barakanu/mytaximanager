import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { purgeExpiredUploadTickets } from "../../src/evidence/uploads";
import { removeAttachment, removeAttachmentsInTransaction } from "../../src/evidence/records";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import {
  OBJECT_DELETION_ESCALATION_ATTEMPTS,
  ObjectDeletionsFailing,
  assertObjectDeletionsDraining,
  deleteQueuedObjects,
  objectDeletionRetryDelayMs,
  queueObjectDeletions,
  retryPendingObjectDeletions,
  useObjectRemoverForTests,
} from "../../src/evidence/object-deletions";
import { createDriver, createManager, db, resetDatabase } from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * An object nothing references must leave the bucket, even when the bucket
 * is not answering at the moment its last reference goes.
 *
 * The store is a stub that can be told to refuse: the thing under test is what
 * the application remembers when a delete fails, not the S3 client.
 */

class StubStore {
  deleted: { key: string; bucket: string | undefined }[] = [];
  refusing = false;
  calls = 0;

  readonly remove = async (key: string, bucket: string | undefined) => {
    this.calls += 1;
    if (this.refusing) throw new TypeError("connect ECONNREFUSED");
    this.deleted.push({ key, bucket });
  };
}

let store: StubStore;
let managerId: string;
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  store = new StubStore();
  useObjectRemoverForTests(store.remove);
  manager = await createManager();
  managerId = manager.id;
});

afterEach(() => {
  useObjectRemoverForTests(null);
});

function key(day = "2026-09-07") {
  return `${day.slice(0, 7)}/${day}/${crypto.randomUUID()}.jpg`;
}

async function attachToDriver(driverId: string) {
  return db.attachment.create({
    data: {
      bucket: "mtm-photos",
      objectKey: key(),
      contentType: "image/jpeg",
      sizeBytes: 4096,
      capturedOn: businessDayToDate(toBusinessDay("2026-09-07")),
      clientMutationId: crypto.randomUUID(),
      uploadedById: managerId,
      driverId,
    },
  });
}

async function queued() {
  return db.pendingObjectDeletion.findMany({ orderBy: { createdAt: "asc" } });
}

describe("removing an attachment", () => {
  it("deletes the object from the bucket it was recorded in, and leaves nothing queued", async () => {
    const driver = await createDriver("Documented");
    const attachment = await attachToDriver(driver.id);

    await removeAttachment(attachment.id, manager);

    expect(store.deleted).toEqual([{ key: attachment.objectKey, bucket: "mtm-photos" }]);
    expect(await queued()).toEqual([]);
  });

  it("keeps the deletion queued when the store is down, and finishes it later", async () => {
    const driver = await createDriver("Documented");
    const attachment = await attachToDriver(driver.id);
    store.refusing = true;

    const before = Date.now();
    await removeAttachment(attachment.id, manager);

    // The row and its audit event are gone and written; the object is not
    // forgotten.
    expect(await db.attachment.count()).toBe(0);
    expect(await db.auditEvent.count({ where: { entityId: attachment.id } })).toBe(1);
    const [row] = await queued();
    expect(row).toMatchObject({
      objectKey: attachment.objectKey,
      bucket: "mtm-photos",
      reason: "ATTACHMENT_REMOVED",
      attempts: 1,
      lastError: "TypeError",
    });
    expect(row!.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + 5 * 60_000);

    // Not retried before its backoff has elapsed…
    store.refusing = false;
    expect(await retryPendingObjectDeletions(new Date(before))).toEqual({
      deleted: 0,
      deferred: 0,
      remaining: 1,
      stuck: 0,
    });
    expect(store.deleted).toEqual([]);

    // …and gone once it has, and the store answers.
    const later = new Date(Date.now() + 6 * 60_000);
    expect(await retryPendingObjectDeletions(later)).toEqual({
      deleted: 1,
      deferred: 0,
      remaining: 0,
      stuck: 0,
    });
    expect(store.deleted).toEqual([{ key: attachment.objectKey, bucket: "mtm-photos" }]);
  });

  it("backs off further each time the store refuses again", async () => {
    const driver = await createDriver("Documented");
    const attachment = await attachToDriver(driver.id);
    store.refusing = true;
    await removeAttachment(attachment.id, manager);

    const now = new Date(Date.now() + 60 * 60_000);
    await retryPendingObjectDeletions(now);
    const [row] = await queued();
    expect(row!.attempts).toBe(2);
    expect(row!.nextAttemptAt).toEqual(new Date(now.getTime() + objectDeletionRetryDelayMs(2)));
  });

  it("queues nothing, and deletes nothing, when the removal is rolled back", async () => {
    const driver = await createDriver("Documented");
    await attachToDriver(driver.id);

    await expect(
      db.$transaction(async (tx) => {
        await removeAttachmentsInTransaction(tx, { driverId: driver.id }, managerId);
        throw new Error("something later in the same transaction failed");
      }),
    ).rejects.toThrow(/later in the same transaction/);

    expect(await db.attachment.count()).toBe(1);
    expect(await queued()).toEqual([]);
    expect(store.calls).toBe(0);
  });

  it("clears every document of a record in one go", async () => {
    const driver = await createDriver("Documented");
    const first = await attachToDriver(driver.id);
    const second = await attachToDriver(driver.id);

    const keys = await db.$transaction((tx) =>
      removeAttachmentsInTransaction(tx, { driverId: driver.id }, managerId),
    );
    expect(keys).toHaveLength(2);
    expect(await deleteQueuedObjects(keys)).toEqual({ deleted: 2, deferred: 0 });
    expect(store.deleted.map((entry) => entry.key).sort()).toEqual(
      [first.objectKey, second.objectKey].sort(),
    );
  });
});

describe("anonymising a driver", () => {
  it("queues the licence scans in the same transaction as the anonymisation", async () => {
    const driver = await db.driver.create({
      data: {
        name: "Departed rider",
        joinedOn: businessDayToDate(toBusinessDay("2026-01-01")),
        status: "LEFT",
        leftOn: businessDayToDate(toBusinessDay("2026-08-31")),
      },
    });
    const scans = [await attachToDriver(driver.id), await attachToDriver(driver.id)];
    store.refusing = true;

    await anonymizeDriver(driver.id, manager, new Date());

    const after = await db.driver.findUniqueOrThrow({ where: { id: driver.id } });
    expect(after.anonymizedAt).not.toBeNull();
    expect(after.name).toBe("");
    expect((await queued()).map((row) => [row.objectKey, row.reason]).sort()).toEqual(
      scans.map((scan) => [scan.objectKey, "ATTACHMENT_REMOVED"]).sort(),
    );

    store.refusing = false;
    await retryPendingObjectDeletions(new Date(Date.now() + 3600_000));
    expect(await queued()).toEqual([]);
  });
});

describe("expired upload tickets", () => {
  it("are exchanged for queued deletions, and a live ticket is left alone", async () => {
    const expired = key();
    const live = key();
    await db.uploadTicket.createMany({
      data: [
        {
          objectKey: expired,
          contentType: "image/jpeg",
          sizeBytes: 1024,
          expiresAt: new Date(Date.now() - 60_000),
          createdById: managerId,
        },
        {
          objectKey: live,
          contentType: "image/jpeg",
          sizeBytes: 1024,
          expiresAt: new Date(Date.now() + 15 * 60_000),
          createdById: managerId,
        },
      ],
    });
    store.refusing = true;

    expect(await purgeExpiredUploadTickets()).toBe(1);

    expect((await db.uploadTicket.findMany()).map((row) => row.objectKey)).toEqual([live]);
    expect(await queued()).toMatchObject([
      { objectKey: expired, bucket: null, reason: "UPLOAD_EXPIRED", attempts: 1 },
    ]);

    store.refusing = false;
    await retryPendingObjectDeletions(new Date(Date.now() + 3600_000));
    expect(store.deleted).toEqual([{ key: expired, bucket: undefined }]);
    expect(await queued()).toEqual([]);
  });
});

describe("draining the queue", () => {
  it("stops early when the store is plainly down, without spending every retry", async () => {
    const keys = Array.from({ length: 5 }, () => key());
    await db.$transaction((tx) =>
      queueObjectDeletions(
        tx,
        keys.map((objectKey) => ({ objectKey, reason: "UPLOAD_EXPIRED" as const })),
      ),
    );
    store.refusing = true;

    const drain = await retryPendingObjectDeletions();
    expect(drain).toEqual({ deleted: 0, deferred: 3, remaining: 5, stuck: 0 });
    // A pass the store refused outright is a failed job, not a done one.
    expect(() => assertObjectDeletionsDraining(drain)).toThrow(ObjectDeletionsFailing);
    const attempts = (await queued()).map((row) => row.attempts).sort();
    expect(attempts).toEqual([0, 0, 1, 1, 1]);
  });

  it("escalates a deletion refused for a day, and fails the drain until it goes", async () => {
    const objectKey = key();
    await db.$transaction((tx) =>
      queueObjectDeletions(tx, [{ objectKey, reason: "ATTACHMENT_REMOVED" }]),
    );
    await db.pendingObjectDeletion.update({
      where: { objectKey },
      data: { attempts: OBJECT_DELETION_ESCALATION_ATTEMPTS - 1 },
    });
    store.refusing = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const drain = await retryPendingObjectDeletions();
    const lines = error.mock.calls.map((call) => JSON.parse(String(call[0])) as object);
    error.mockRestore();

    expect(drain).toEqual({ deleted: 0, deferred: 1, remaining: 1, stuck: 1 });
    expect(lines).toEqual([
      expect.objectContaining({ event: "storage.delete.stuck", level: "error", attempts: 8 }),
    ]);
    let failure: unknown;
    try {
      assertObjectDeletionsDraining(drain);
    } catch (caught) {
      failure = caught;
    }
    expect(failure).toBeInstanceOf(ObjectDeletionsFailing);
    expect((failure as ObjectDeletionsFailing).outcome).toEqual(drain);

    // A pass that deleted what it tried, with nothing stuck, is a success.
    expect(
      assertObjectDeletionsDraining({ deleted: 2, deferred: 1, remaining: 1, stuck: 0 }),
    ).toMatchObject({ deleted: 2 });
  });

  it("leaves a key queued twice with the backoff it already had", async () => {
    const objectKey = key();
    await db.$transaction((tx) =>
      queueObjectDeletions(tx, [{ objectKey, reason: "UPLOAD_REJECTED" }]),
    );
    await db.pendingObjectDeletion.update({ where: { objectKey }, data: { attempts: 4 } });
    await db.$transaction((tx) =>
      queueObjectDeletions(tx, [{ objectKey, reason: "ATTACHMENT_REMOVED" }]),
    );
    expect(await queued()).toMatchObject([{ objectKey, attempts: 4, reason: "UPLOAD_REJECTED" }]);
  });

  it("does nothing, and says so, when no store is configured", async () => {
    useObjectRemoverForTests(null);
    vi.stubEnv("STORAGE_BUCKET", undefined);
    await db.$transaction((tx) =>
      queueObjectDeletions(tx, [{ objectKey: key(), reason: "UPLOAD_EXPIRED" }]),
    );
    expect(await retryPendingObjectDeletions()).toEqual({
      deleted: 0,
      deferred: 0,
      remaining: 1,
      stuck: 0,
      skipped: "storage-not-configured",
    });
  });

  it("waits five minutes, doubling, never more than twelve hours", () => {
    expect([1, 2, 3, 8, 9, 20].map((n) => objectDeletionRetryDelayMs(n) / 60_000)).toEqual([
      5, 10, 20, 640, 720, 720,
    ]);
  });
});

describe("the queue table", () => {
  it("refuses a reason nothing handles and a key that would name the bucket", async () => {
    await expect(
      db.$executeRaw`INSERT INTO pending_object_deletions ("objectKey", reason) VALUES ('k', 'WHIM')`,
    ).rejects.toThrow(/pending_object_deletions_reason_known/);
    await expect(
      db.$executeRaw`INSERT INTO pending_object_deletions ("objectKey", reason) VALUES ('', 'UPLOAD_EXPIRED')`,
    ).rejects.toThrow(/pending_object_deletions_key_not_empty/);
  });

  it("is reachable by the application role, which still cannot truncate it", async () => {
    const [row] = await db.$queryRaw<
      { outbox: boolean; outboxTruncate: boolean; deliveries: boolean; runs: boolean }[]
    >`
      SELECT
        has_table_privilege(current_user, 'pending_object_deletions', 'SELECT, INSERT, UPDATE, DELETE') AS outbox,
        has_table_privilege(current_user, 'pending_object_deletions', 'TRUNCATE') AS "outboxTruncate",
        has_table_privilege(current_user, 'notification_deliveries', 'SELECT, INSERT, DELETE') AS deliveries,
        has_table_privilege(current_user, 'scheduler_runs', 'SELECT, INSERT, UPDATE') AS runs
    `;
    expect(row).toEqual({ outbox: true, outboxTruncate: false, deliveries: true, runs: true });
  });
});
