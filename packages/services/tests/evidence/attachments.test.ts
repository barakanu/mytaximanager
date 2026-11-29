import { LEGACY_FLEET_ID } from "@mtm/database";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  GPS_POINTER,
  WHERE,
  contains,
  heicWithLocation,
  jpegWithLocation,
  plainJpeg,
} from "@mtm/domain/testing";
import { dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { MAX_ATTACHMENT_BYTES } from "@mtm/domain/attachments";
import { isMintedObjectKey } from "@mtm/platform/storage";
import { FakeObjectStore } from "@mtm/platform/storage/testing";
import { confirmUpload } from "../../src/evidence/confirmation";
import {
  MAX_DAILY_UPLOADS,
  MAX_OUTSTANDING_UPLOADS,
  purgeExpiredUploadTickets,
  requestUpload,
} from "../../src/evidence/uploads";
import { type AttachmentSubject } from "../../src/evidence/subject";
import { listAttachmentsFor, removeAttachment, viewUrl } from "../../src/evidence/records";
import { recordContribution } from "../../src/documents/contributions";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { closePeriod } from "../../src/ledger/closing";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import type { Actor } from "../../src/shared/actor";
import {
  asOwner,
  createDriver,
  createManager,
  createPartner,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import { TODAY } from "../support/clock";

/**
 * Attaching a photograph: a ticket, an upload straight to storage, a
 * confirmation — and who may read what comes out of it.
 *
 * Storage is a real HTTP conversation with an in-process store (see
 * `@mtm/platform/storage/testing`), so the ticket is signed and the object is headed by
 * the code that runs in production.
 */

const DAY = toBusinessDay("2026-09-07");

/** Bytes that start the way a file of that type starts, padded to a length. */
function fileOf(signature: readonly number[], length = 4096): Uint8Array {
  const bytes = new Uint8Array(length).fill(0x20);
  bytes.set(signature);
  return bytes;
}
/** A JPEG with no metadata, as a phone's canvas writes one: recorded as it was sent. */
const JPEG = plainJpeg(4096 - plainJpeg().length);
const PDF = fileOf([0x25, 0x50, 0x44, 0x46, 0x2d]);
const HTML = new TextEncoder().encode("<html><body onload=steal()>".padEnd(4096));

const store = new FakeObjectStore();
let manager: Actor;
let partner: Actor;
let otherPartner: Actor;

beforeAll(async () => {
  await store.start();
});

afterAll(async () => {
  await store.stop();
});

beforeEach(async () => {
  await resetDatabase();
  store.reset();
  manager = await createManager();
  partner = await createPartner("partner@test.local");
  otherPartner = await createPartner("other-partner@test.local");
});

async function expense() {
  const { expense } = await recordExpense(
    {
      clientMutationId: mutationId(),
      date: DAY,
      category: "REPAIR",
      amount: 12_000,
      account: "CASH",
      description: "Clutch cable",
    },
    manager,
  );
  return expense;
}

async function contributionOf(partnerId: string) {
  const { contribution } = await recordContribution(
    { clientMutationId: mutationId(), date: DAY, partnerId, amount: 250_000 },
    { id: partnerId, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
  );
  return contribution;
}

/** A ticket, then the bytes sent where it says, as the browser does. */
async function uploaded(uploader: Actor = manager, contentType = "image/jpeg", bytes = JPEG) {
  const ticket = await requestUpload(
    { contentType, sizeBytes: bytes.length, day: DAY },
    uploader,
    new Date(),
  );
  expect(await store.upload(ticket.url, contentType, bytes)).toBe(200);
  return ticket;
}

describe("asking to upload", () => {
  it("issues a ticket for a minted key, signed for that key, size and a quarter of an hour", async () => {
    const before = Date.now();
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
      manager,
      new Date(),
    );

    expect(isMintedObjectKey(ticket.key)).toBe(true);
    expect(ticket.key.startsWith(`${LEGACY_FLEET_ID}/2026-09/${DAY}/`)).toBe(true);
    expect(ticket.expiresInSeconds).toBe(15 * 60);

    const url = new URL(ticket.url);
    expect(url.origin).toBe(store.endpoint);
    expect(url.pathname).toBe(`/${store.bucket}/${ticket.key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    // The size and the type are both part of what is signed, so the browser
    // can neither send more under this permission nor call it something else.
    const signed = url.searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
    expect(signed).toEqual(expect.arrayContaining(["content-length", "content-type", "host"]));

    const row = await db.uploadTicket.findUniqueOrThrow({ where: { objectKey: ticket.key } });
    expect(row).toMatchObject({
      contentType: "image/jpeg",
      sizeBytes: 4096,
      createdById: manager.id,
    });
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 900_000 - 1_000);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 900_000 + 1_000);
  });

  it("files the object under the fleet's today when no day is given", async () => {
    const ticket = await requestUpload(
      { contentType: "application/pdf", sizeBytes: 10 },
      manager,
      new Date(),
    );

    const today = TODAY;
    expect(ticket.key.startsWith(`${LEGACY_FLEET_ID}/${today.slice(0, 7)}/${today}/`)).toBe(true);
    expect(ticket.key.endsWith(".pdf")).toBe(true);
  });

  it.each([
    [
      "a type that is not a photograph or a PDF",
      "application/zip",
      4096,
      "attachment.unsupportedType",
      undefined,
    ],
    ["an empty file", "image/jpeg", 0, "attachment.emptyFile", undefined],
    [
      "a file over the limit",
      "image/jpeg",
      MAX_ATTACHMENT_BYTES + 1,
      "attachment.tooLarge",
      { limit: MAX_ATTACHMENT_BYTES / (1024 * 1024) },
    ],
  ])(
    "refuses %s, and issues no ticket",
    async (_label, contentType, sizeBytes, messageKey, params) => {
      await expect(
        requestUpload({ contentType, sizeBytes, day: DAY }, manager, new Date()),
      ).rejects.toMatchObject({
        code: "INVALID_INPUT",
        messageKey,
        ...(params ? { params } : {}),
      });

      expect(await db.uploadTicket.count()).toBe(0);
    },
  );
});

describe("asking for too many uploads", () => {
  const smallTicket = (uploader: Actor) =>
    requestUpload({ contentType: "image/jpeg", sizeBytes: 10, day: DAY }, uploader, new Date());

  it("refuses a ticket beyond the number one person may hold unconfirmed", async () => {
    for (let index = 0; index < MAX_OUTSTANDING_UPLOADS; index += 1) {
      await smallTicket(manager);
    }

    // 429, which the device reads as "wait", keeping the photograph queued.
    await expect(smallTicket(manager)).rejects.toMatchObject({
      status: 429,
      messageKey: "attachment.tooManyUploads",
    });
    expect(await db.uploadTicket.count()).toBe(MAX_OUTSTANDING_UPLOADS);

    // Somebody else's allowance is their own.
    await expect(smallTicket(partner)).resolves.toMatchObject({ expiresInSeconds: 900 });
  });

  it("refuses a ticket beyond a day's uploads, confirmed or not", async () => {
    // Expired tickets are no longer outstanding, but still count for the day.
    await db.uploadTicket.createMany({
      data: Array.from({ length: MAX_DAILY_UPLOADS }, () => ({
        objectKey: `2026-09/${DAY}/${crypto.randomUUID()}.jpg`,
        contentType: "image/jpeg",
        sizeBytes: 10,
        expiresAt: new Date(Date.now() - 1_000),
        createdById: manager.id,
      })),
    });

    await expect(smallTicket(manager)).rejects.toMatchObject({
      messageKey: "attachment.tooManyUploads",
    });
  });
});

describe("confirming an upload", () => {
  it("records a copy of what storage holds, consumes the ticket, and retires the upload key", async () => {
    const receipt = await expense();
    // Announced 4096 bytes; 1000 arrived. The row believes the store.
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
      manager,
      new Date(),
    );
    await store.upload(ticket.url, "image/jpeg", plainJpeg(1000 - plainJpeg().length));

    const { attachment, alreadyRecorded } = await confirmUpload(
      {
        clientMutationId: mutationId(),
        objectKey: ticket.key,
        subject: { expenseId: receipt.id },
        caption: "Invoice",
      },
      manager,
      new Date(),
    );

    expect(alreadyRecorded).toBe(false);
    expect(attachment).toMatchObject({
      bucket: store.bucket,
      contentType: "image/jpeg",
      sizeBytes: 1000,
      fileName: null,
      caption: "Invoice",
    });
    expect(dateToBusinessDay(attachment.capturedOn)).toBe(DAY);
    expect(await db.uploadTicket.count()).toBe(0);

    // The recorded object is a copy under a key no upload URL was issued for,
    // and the key the browser could still write to is gone.
    expect(attachment.objectKey).not.toBe(ticket.key);
    expect(isMintedObjectKey(attachment.objectKey)).toBe(true);
    expect(attachment.objectKey.startsWith(`${LEGACY_FLEET_ID}/2026-09/${DAY}/`)).toBe(true);
    expect(await db.attachment.findUniqueOrThrow({ where: { id: attachment.id } })).toMatchObject({
      uploadKey: ticket.key,
    });
    expect(store.objects.get(attachment.objectKey)?.contentType).toBe("image/jpeg");
    expect(store.objects.has(ticket.key)).toBe(false);
    expect(await db.pendingObjectDeletion.count()).toBe(0);
  });

  it("records a photograph without where it was taken, and its picture as sent", async () => {
    const receipt = await expense();
    const { file, picture } = jpegWithLocation(1);
    const ticket = await uploaded(manager, "image/jpeg", file);

    const { attachment } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    // The row and the store agree on the copy, which is the picture alone.
    const kept = store.objects.get(attachment.objectKey)!;
    expect(kept.bytes).toEqual(picture);
    expect(attachment.sizeBytes).toBe(picture.length);
    expect(kept).toMatchObject({ contentType: "image/jpeg", sizeBytes: picture.length });
    expect(contains(kept.bytes!, WHERE)).toBe(false);
    expect(contains(kept.bytes!, GPS_POINTER)).toBe(false);
    // Read once, whole, as the version inspected; written back by the
    // application, never copied in the store.
    const read = store.requests.find((r) => r.method === "GET" && r.headers["if-match"]);
    expect(read?.path).toBe(`/${store.bucket}/${ticket.key}`);
    expect(store.requests.some((r) => r.headers["x-amz-copy-source"])).toBe(false);
    expect(store.objects.has(ticket.key)).toBe(false);
  });

  it("records a HEIC at its length, its EXIF and XMP blanked in place", async () => {
    const receipt = await expense();
    const { file, exif } = heicWithLocation();
    const ticket = await uploaded(manager, "image/heic", file);

    const { attachment } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    const kept = store.objects.get(attachment.objectKey)!.bytes!;
    expect(attachment.sizeBytes).toBe(file.length);
    expect(contains(kept, WHERE)).toBe(false);
    expect(kept.subarray(...exif).every((byte) => byte === 0)).toBe(true);
  });

  it("copies a document in the store, as it was sent", async () => {
    const receipt = await expense();
    const ticket = await uploaded(manager, "application/pdf", PDF);

    const { attachment } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    expect(store.objects.get(attachment.objectKey)?.bytes).toEqual(PDF);
    expect(store.requests.some((r) => r.headers["x-amz-copy-source"])).toBe(true);
  });

  it("answers a store that cannot be read whole as a store that did not answer", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    store.refusingReads.add(ticket.key);

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "attachment.storageUnreachable" });
    expect(await db.attachment.count()).toBe(0);
    expect(await db.uploadTicket.count()).toBe(1);
  });

  it("keeps a later upload to the same URL away from the attachment", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    const { attachment } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    // The URL is still inside its quarter of an hour.
    expect(await store.upload(ticket.url, "image/jpeg", HTML)).toBe(200);

    expect(store.objects.get(attachment.objectKey)?.bytes?.subarray(0, 3)).toEqual(
      new Uint8Array([0xff, 0xd8, 0xff]),
    );
  });

  it("refuses a file whose contents are not the type it was uploaded as, and deletes both copies", async () => {
    const receipt = await expense();
    const ticket = await uploaded(manager, "image/jpeg", HTML);

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "attachment.contentMismatch" });

    expect(await db.attachment.count()).toBe(0);
    expect(await db.uploadTicket.count()).toBe(0);
    expect(store.objects.size).toBe(0);
    expect(await db.pendingObjectDeletion.count()).toBe(0);
  });

  it("refuses an object stored as another type than the ticket authorised", async () => {
    const receipt = await expense();
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
      manager,
      new Date(),
    );
    // What a store that did not honour the signed type would hold.
    store.place(ticket.key, { contentType: "application/pdf", sizeBytes: 4096, bytes: PDF });

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "attachment.unsupportedType" });
    expect(store.objects.has(ticket.key)).toBe(false);
  });

  it("copies nothing when the upload is replaced between inspection and copy", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    store.beforeCopy = (sourceKey) => {
      const current = store.objects.get(sourceKey);
      if (current) store.objects.set(sourceKey, { ...current, bytes: HTML, etag: '"swapped"' });
    };

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "attachment.uploadIncomplete" });

    expect(await db.attachment.count()).toBe(0);
    expect([...store.objects.keys()]).toEqual([ticket.key]);
    expect(await db.uploadTicket.count()).toBe(1);
  });

  it("answers a replay of the same confirmation with the row already recorded", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    const input = {
      clientMutationId: mutationId(),
      objectKey: ticket.key,
      subject: { expenseId: receipt.id },
    };

    const first = await confirmUpload(input, manager, new Date());
    const replay = await confirmUpload(input, manager, new Date());

    expect(replay.alreadyRecorded).toBe(true);
    expect(replay.attachment.id).toBe(first.attachment.id);
    expect(await db.attachment.count()).toBe(1);
  });

  it("answers a device resuming after its tickets lapsed and were purged, on the key it first confirmed", async () => {
    // What a phone does when a confirmation it stopped waiting for was recorded:
    // it gives up on that key, uploads under a new ticket, is told the id is
    // taken, and asks again on the first key.
    const receipt = await expense();
    const first = await uploaded();
    const clientMutationId = mutationId();
    const input = { clientMutationId, subject: { expenseId: receipt.id } };
    const recorded = await confirmUpload({ ...input, objectKey: first.key }, manager, new Date());
    const second = await uploaded();

    const later = new Date(Date.now() + 24 * 3600 * 1000);
    expect(await purgeExpiredUploadTickets(later)).toBe(1);

    await expect(
      confirmUpload({ ...input, objectKey: second.key }, manager, new Date()),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      messageKey: "sync.mutationReused",
    });
    const replay = await confirmUpload({ ...input, objectKey: first.key }, manager, new Date());
    expect(replay).toMatchObject({
      alreadyRecorded: true,
      attachment: { id: recorded.attachment.id },
    });
    expect(await db.attachment.count()).toBe(1);
  });

  it("refuses a record that no longer exists as not found, before copying anything", async () => {
    const ticket = await uploaded();

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: "0190a1b2-0000-7000-8000-000000000001" },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      messageKey: "errors.NOT_FOUND",
      params: { what: "expense.one" },
    });
    expect(await db.attachment.count()).toBe(0);
    expect([...store.objects.keys()]).toEqual([ticket.key]);
  });

  it("refuses a reused mutation id for another upload, record or person, without the row", async () => {
    const receipt = await expense();
    const own = await contributionOf(partner.id);
    const ticket = await uploaded();
    const clientMutationId = mutationId();
    await confirmUpload(
      { clientMutationId, objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    const anotherUpload = (await uploaded()).key;
    const anotherExpense = (await expense()).id;
    for (const [different, by] of [
      [{ objectKey: anotherUpload, subject: { expenseId: receipt.id } }, manager],
      [{ objectKey: ticket.key, subject: { expenseId: anotherExpense } }, manager],
      [{ objectKey: ticket.key, subject: { contributionId: own.id } }, partner],
    ] as const) {
      await expect(
        confirmUpload({ clientMutationId, ...different }, by, new Date()),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        messageKey: "sync.mutationReused",
      });
    }
    expect(await db.attachment.count()).toBe(1);
  });

  it("refuses a second confirmation of a ticket already used", async () => {
    const receipt = await expense();
    const ticket = await uploaded();

    await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { expenseId: receipt.id } },
      manager,
      new Date(),
    );

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: (await expense()).id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "attachment.uploadIncomplete" });
    expect(await db.attachment.count()).toBe(1);
  });

  it("refuses to bind someone else's upload, and leaves their ticket for them", async () => {
    const own = await contributionOf(otherPartner.id);
    const ticket = await uploaded(partner);

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { contributionId: own.id },
        },
        otherPartner,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    expect(await db.attachment.count()).toBe(0);
    expect(await db.uploadTicket.count()).toBe(1);
  });

  it("refuses a key with no ticket, or whose ticket has expired", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    // The application never moves a ticket's expiry, and holds no grant to: the
    // owner ages it, as time would — to a second before the application's now,
    // which is the clock the confirmation reads.
    const lapsed = new Date(Date.now() - 1_000).toISOString();
    await asOwner(
      `UPDATE upload_tickets SET "expiresAt" = '${lapsed}'
        WHERE "objectKey" = '${ticket.key.replaceAll("'", "''")}'`,
    );

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ messageKey: "attachment.uploadIncomplete" });
    expect(await db.attachment.count()).toBe(0);
  });

  it("refuses a ticket whose file never reached storage, and keeps the ticket", async () => {
    const receipt = await expense();
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
      manager,
      new Date(),
    );

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "attachment.uploadIncomplete" });
    // The upload may still be on its way over a weak connection.
    expect(await db.uploadTicket.count()).toBe(1);
  });

  it("says the store did not answer, rather than that the file is missing", async () => {
    const receipt = await expense();
    const ticket = await uploaded();
    store.refusing.add(ticket.key);

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "attachment.storageUnreachable" });
    expect(await db.uploadTicket.count()).toBe(1);
  });

  it.each([
    [
      "a type it does not accept",
      { contentType: "text/html", sizeBytes: 4096 },
      "attachment.unsupportedType",
    ],
    [
      "more bytes than the limit",
      { contentType: "image/jpeg", sizeBytes: MAX_ATTACHMENT_BYTES + 1 },
      "attachment.tooLarge",
    ],
    ["nothing at all", { contentType: "image/jpeg", sizeBytes: 0 }, "attachment.emptyFile"],
  ])(
    "refuses an object that arrived as %s, and removes it from the bucket",
    async (_label, arrived, messageKey) => {
      const receipt = await expense();
      const ticket = await requestUpload(
        { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
        manager,
        new Date(),
      );
      store.place(ticket.key, arrived);

      await expect(
        confirmUpload(
          {
            clientMutationId: mutationId(),
            objectKey: ticket.key,
            subject: { expenseId: receipt.id },
          },
          manager,
          new Date(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey });

      expect(await db.attachment.count()).toBe(0);
      expect(await db.uploadTicket.count()).toBe(0);
      expect(store.objects.has(ticket.key)).toBe(false);
      // Deleted at once, so nothing is left queued for the worker.
      expect(await db.pendingObjectDeletion.count()).toBe(0);
    },
  );

  it("refuses a key this application did not mint", async () => {
    const receipt = await expense();

    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: `2026-09/${DAY}/../../elsewhere.jpg`,
          subject: { expenseId: receipt.id },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "attachment.unrecognisedKey" });
  });

  it("refuses to document no record, or two at once", async () => {
    const receipt = await expense();
    const driver = await createDriver();
    const ticket = await uploaded();

    for (const subject of [{}, { expenseId: receipt.id, driverId: driver.id }]) {
      await expect(
        confirmUpload(
          { clientMutationId: mutationId(), objectKey: ticket.key, subject },
          manager,
          new Date(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "attachment.oneSubject" });
    }
    expect(await db.uploadTicket.count()).toBe(1);
  });
});

describe("who may attach and remove", () => {
  /** A fresh upload by `by`, confirmed onto `subject` by the same person. */
  async function confirmOnto(subject: AttachmentSubject, by: Actor) {
    const { key } = await uploaded(by);
    return confirmUpload(
      { clientMutationId: mutationId(), objectKey: key, subject },
      by,
      new Date(),
    );
  }

  it("lets the manager document anything", async () => {
    const driver = await createDriver();
    await expect(confirmOnto({ driverId: driver.id }, manager)).resolves.toMatchObject({
      alreadyRecorded: false,
    });
    await expect(confirmOnto({ expenseId: (await expense()).id }, manager)).resolves.toMatchObject({
      alreadyRecorded: false,
    });
  });

  it("lets a partner document their own contribution, and nothing else", async () => {
    const own = await contributionOf(partner.id);
    const theirs = await contributionOf(otherPartner.id);
    const driver = await createDriver();

    await expect(confirmOnto({ contributionId: own.id }, partner)).resolves.toMatchObject({
      alreadyRecorded: false,
    });
    for (const subject of [
      { contributionId: theirs.id },
      { expenseId: (await expense()).id },
      { driverId: driver.id },
    ]) {
      await expect(confirmOnto(subject, partner)).rejects.toMatchObject({
        code: "NOT_AUTHORISED",
      });
    }
    expect(await db.attachment.count()).toBe(1);
  });

  it("lets any account ask for a ticket: a ticket names no record, the confirmation decides", async () => {
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: 4096, day: DAY },
      partner,
      new Date(),
    );
    expect(isMintedObjectKey(ticket.key)).toBe(true);
    expect(await db.uploadTicket.count({ where: { createdById: partner.id } })).toBe(1);
  });

  it("lets a partner withdraw only what is on their own contribution", async () => {
    const own = await contributionOf(partner.id);
    const theirs = await contributionOf(otherPartner.id);

    const onOwn = await confirmOnto({ contributionId: own.id }, partner);
    const onTheirs = await confirmOnto({ contributionId: theirs.id }, otherPartner);
    const onExpense = await confirmOnto({ expenseId: (await expense()).id }, manager);

    for (const id of [onTheirs.attachment.id, onExpense.attachment.id, crypto.randomUUID()]) {
      await expect(removeAttachment(id, partner)).rejects.toMatchObject({
        code: "NOT_AUTHORISED",
      });
    }
    await removeAttachment(onOwn.attachment.id, partner);
    await removeAttachment(onExpense.attachment.id, manager);
    expect(await db.attachment.findMany({ select: { id: true } })).toEqual([
      { id: onTheirs.attachment.id },
    ]);
  });
});

describe("documents of a record the books have frozen", () => {
  async function attach(subject: AttachmentSubject, by: Actor = manager) {
    const { key } = await uploaded(by);
    return (
      await confirmUpload(
        { clientMutationId: mutationId(), objectKey: key, subject },
        by,
        new Date(),
      )
    ).attachment;
  }

  it("stay on a voided record, whoever asks, and the database says so too", async () => {
    const receipt = await expense();
    const attachment = await attach({ expenseId: receipt.id });
    await voidExpense(receipt.id, "entered twice", manager);

    await expect(removeAttachment(attachment.id, manager)).rejects.toMatchObject({
      messageKey: "attachment.keptWithRecord",
    });
    await expect(db.attachment.delete({ where: { id: attachment.id } })).rejects.toThrow(
      /voided record keeps its documents/,
    );
    expect(await db.attachment.count({ where: { id: attachment.id } })).toBe(1);
  });

  it("stay on a record dated in a closed period", async () => {
    // The transfer receipt behind a contribution the books are closed through
    // is the evidence for a final figure.
    const contribution = await contributionOf(partner.id);
    const receipt = await attach({ contributionId: contribution.id }, partner);
    await closePeriod(DAY, manager);

    // Hers to withdraw, and still kept: the record is final.
    await expect(removeAttachment(receipt.id, partner)).rejects.toMatchObject({
      messageKey: "attachment.keptWithRecord",
    });
    await expect(db.attachment.delete({ where: { id: receipt.id } })).rejects.toThrow(
      /closed period keeps its documents/,
    );
  });

  it("can still be added to: evidence found late only grows the file", async () => {
    const receipt = await expense();
    await voidExpense(receipt.id, "entered twice", manager);
    await closePeriod(DAY, manager);

    await expect(attach({ expenseId: receipt.id })).resolves.toMatchObject({
      id: expect.any(String),
    });
  });

  it("leave an open record's documents free to withdraw", async () => {
    const attachment = await attach({ expenseId: (await expense()).id });
    await removeAttachment(attachment.id, manager);
    expect(await db.attachment.count({ where: { id: attachment.id } })).toBe(0);
  });

  it("refuse a new document for a driver whose personal data was erased", async () => {
    const driver = await createDriver();
    await db.driver.update({ where: { id: driver.id }, data: { status: "LEFT" } });
    await anonymizeDriver(driver.id, manager, new Date());

    await expect(attach({ driverId: driver.id })).rejects.toMatchObject({
      messageKey: "attachment.driverErased",
    });
    await expect(
      db.attachment.create({
        data: {
          bucket: "b",
          objectKey: "k",
          contentType: "image/jpeg",
          sizeBytes: 1,
          capturedOn: new Date("2026-09-07"),
          driverId: driver.id,
          clientMutationId: mutationId(),
        },
      }),
    ).rejects.toThrow(/erased takes no new documents/);
  });
});

describe("reading attachments", () => {
  async function attachedTo(subject: { expenseId?: string; driverId?: string }) {
    const { attachment } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: (await uploaded()).key, subject },
      manager,
      new Date(),
    );
    return attachment;
  }

  it("lists the receipts behind a record for a partner, oldest first", async () => {
    const receipt = await expense();
    const first = await attachedTo({ expenseId: receipt.id });
    const second = await attachedTo({ expenseId: receipt.id });
    await attachedTo({ expenseId: (await expense()).id });

    const listed = await listAttachmentsFor({ expenseId: receipt.id }, partner, 10);

    expect(listed.map((attachment) => attachment.id)).toEqual([first.id, second.id]);
    // What a screen shows of each, and not where it lives in the store.
    expect(Object.keys(listed[0]!).sort()).toEqual(["contentType", "fileName", "id", "sizeBytes"]);
    expect(await listAttachmentsFor({ expenseId: receipt.id }, partner, 1)).toEqual([listed[0]]);
  });

  it("refuses a partner the whole list of a driver's documents", async () => {
    const driver = await createDriver();
    await attachedTo({ driverId: driver.id });

    await expect(listAttachmentsFor({ driverId: driver.id }, partner, 10)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    expect(await listAttachmentsFor({ driverId: driver.id }, manager, 10)).toHaveLength(1);
  });

  it("signs a short-lived link for an attachment the reader may see", async () => {
    const attachment = await attachedTo({ expenseId: (await expense()).id });

    for (const reader of [manager, partner]) {
      const url = new URL(await viewUrl(attachment.id, reader));
      expect(url.pathname).toBe(`/${store.bucket}/${attachment.objectKey}`);
      expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
      expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
      // Served as the type it was accepted as, and shown rather than downloaded.
      expect(url.searchParams.get("response-content-type")).toBe("image/jpeg");
      expect(url.searchParams.get("response-content-disposition")).toMatch(/^inline;/);
    }
  });

  it("signs a document as a download, never as something to render", async () => {
    const { attachment } = await confirmUpload(
      {
        clientMutationId: mutationId(),
        objectKey: (await uploaded(manager, "application/pdf", PDF)).key,
        subject: { expenseId: (await expense()).id },
      },
      manager,
      new Date(),
    );

    const url = new URL(await viewUrl(attachment.id, manager));
    expect(url.searchParams.get("response-content-type")).toBe("application/pdf");
    expect(url.searchParams.get("response-content-disposition")).toMatch(/^attachment;/);
  });

  it("refuses a partner a link to a driver's document, whatever id they hold", async () => {
    const driver = await createDriver();
    const licence = await attachedTo({ driverId: driver.id });

    await expect(viewUrl(licence.id, partner)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    // An id that matches nothing is refused the same way, so a partner cannot
    // tell a licence photograph from a guess.
    await expect(viewUrl(crypto.randomUUID(), partner)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await expect(viewUrl(crypto.randomUUID(), manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await viewUrl(licence.id, manager)).toContain(licence.objectKey);
  });
});
