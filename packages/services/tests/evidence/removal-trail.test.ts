import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay as day } from "@mtm/domain";
import { removeAttachment, removeAttachmentsInTransaction } from "../../src/evidence/records";
import { createDriver, createManager, db, resetDatabase } from "../support/helpers";

/**
 * Everything that changes without leaving a ledger entry leaves an event here.
 *
 * The ledger historises money. These are the other changes a reader has to be
 * able to reconstruct: here, who removed a receipt (credentials, sessions and
 * preferences: `identity/audit-trail.test.ts`). Each assertion also pins down
 * what must *not* be recorded — the trail cannot be edited or deleted, so a
 * name written into it outlives the erasure it describes.
 */

beforeEach(resetDatabase);

async function eventsFor(entityId: string) {
  return db.auditEvent.findMany({ where: { entityId }, orderBy: { occurredAt: "asc" } });
}

async function makeAttachment(driverId: string, uploadedById: string, fileName: string) {
  return db.attachment.create({
    data: {
      bucket: "mtm",
      objectKey: `2026/09/07/${crypto.randomUUID()}.jpg`,
      contentType: "image/jpeg",
      sizeBytes: 4096,
      capturedOn: businessDayToDate(day("2026-09-07")),
      clientMutationId: crypto.randomUUID(),
      fileName,
      uploadedById,
      driverId,
    },
  });
}

/** A driver's documents cleared the way an erasure clears them, in one transaction. */
async function clearDocumentsOf(driverId: string, actorId?: string): Promise<number> {
  const keys = await db.$transaction((tx) =>
    removeAttachmentsInTransaction(tx, { driverId }, actorId),
  );
  return keys.length;
}

describe("removing evidence", () => {
  it("records what the attachment was, without what the file was called", async () => {
    const manager = await createManager("evidence@test.local");
    const driver = await createDriver("Licence holder");
    const attachment = await makeAttachment(driver.id, manager.id, "permis-recto.jpg");

    await removeAttachment(attachment.id, manager);

    const event = (await eventsFor(attachment.id))[0]!;
    expect(event.action).toBe("DELETE");
    expect(event.entityType).toBe("Attachment");
    expect(event.actorId).toBe(manager.id);
    expect(event.before).toMatchObject({
      objectKey: attachment.objectKey,
      sizeBytes: 4096,
      driverId: driver.id,
      hadFileName: true,
    });
    // The name of the file is the name of the person often enough that it must
    // not survive in a table nothing can delete from.
    expect(JSON.stringify(event.before)).not.toContain("permis-recto");
  });

  it("records one event per attachment when a driver's are cleared", async () => {
    const manager = await createManager("bulk@test.local");
    const driver = await createDriver("Departing");
    const first = await makeAttachment(driver.id, manager.id, "a.jpg");
    const second = await makeAttachment(driver.id, manager.id, "b.jpg");

    expect(await clearDocumentsOf(driver.id, manager.id)).toBe(2);

    expect(await eventsFor(first.id)).toHaveLength(1);
    expect(await eventsFor(second.id)).toHaveLength(1);
  });

  it("leaves nothing behind when there was nothing to remove", async () => {
    const driver = await createDriver("Undocumented");
    expect(await clearDocumentsOf(driver.id)).toBe(0);
    expect(await db.auditEvent.count()).toBe(0);
  });
});
