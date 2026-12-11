import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { plainJpeg } from "@mtm/domain/testing";
import { addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { FakeObjectStore } from "@mtm/platform/storage/testing";
import { removeAttachment, listAttachmentsFor, viewUrl } from "../../src/evidence/records";
import { confirmUpload } from "../../src/evidence/confirmation";
import { requestUpload } from "../../src/evidence/uploads";
import { revertChange } from "../../src/audit/revert";
import {
  createLogEntry,
  getLogEntry,
  listLogEntries,
  updateLogEntry,
} from "../../src/fleet/logbook";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { clockAt, onDatabaseClock, restoreClock, TODAY } from "../support/clock";

/**
 * The logbook: dated notes, attached to a motorcycle, a driver or the fleet,
 * corrected with a reason and never deleted.
 *
 * Half of what is proved here is the database's: the kinds it accepts, a note
 * that says nothing, an attachment that would document two things, and a role
 * that cannot delete. A unit test cannot reach any of it.
 */

const DAY = toBusinessDay("2026-09-18");
let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

const note = (overrides: Partial<Parameters<typeof createLogEntry>[0]> = {}) => ({
  day: DAY,
  kind: "INCIDENT" as const,
  text: "Accident at the roundabout.\nThe police took a statement.",
  ...overrides,
});

describe("writing a note", () => {
  it("records it with its subjects and author, and audits the creation under its own lineage", async () => {
    const motorcycle = await createMotorcycle({ number: 5 });
    const driver = await createDriver("Rosalind Franklin");

    const created = await createLogEntry(
      note({ motorcycleId: motorcycle.id, driverId: driver.id }),
      manager,
      TODAY,
    );

    expect(created).toMatchObject({
      day: DAY,
      kind: "INCIDENT",
      text: "Accident at the roundabout.\nThe police took a statement.",
      motorcycle: { id: motorcycle.id, number: 5 },
      driver: { id: driver.id, name: "Rosalind Franklin" },
      createdBy: { id: managerId, name: "Test manager" },
      attachments: [],
    });
    expect(await getLogEntry(created.id)).toEqual(created);

    const [event] = await trailOf("LogEntry", created.id);
    expect(event).toMatchObject({
      action: "CREATE",
      lineageId: created.id,
      actor: { id: managerId },
      after: { kind: "INCIDENT", motorcycleId: motorcycle.id, driverId: driver.id },
    });
  });

  it("can be about the fleet as a whole", async () => {
    const created = await createLogEntry(note({ kind: "GENERAL" }), manager, TODAY);
    expect(created.motorcycle).toBeNull();
    expect(created.driver).toBeNull();
  });

  it("refuses a day the fleet's calendar has not reached, naming the field", async () => {
    const tomorrow = addDays(TODAY, 1);
    await expect(createLogEntry(note({ day: tomorrow }), manager, TODAY)).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { field: "day" },
    });
    expect(await db.logEntry.count()).toBe(0);
  });

  it("refuses a motorcycle or a driver the fleet does not have, by name", async () => {
    const unknown = mutationId();
    await expect(
      createLogEntry(note({ motorcycleId: unknown }), manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "errors.NOT_FOUND",
      params: { what: "motorcycle.one" },
    });
    await expect(createLogEntry(note({ driverId: unknown }), manager, TODAY)).rejects.toMatchObject(
      {
        messageKey: "errors.NOT_FOUND",
        params: { what: "driver.one" },
      },
    );
    expect(await db.logEntry.count()).toBe(0);
  });

  it("answers a missing note by name", async () => {
    await expect(getLogEntry(mutationId())).rejects.toMatchObject({
      messageKey: "errors.NOT_FOUND",
      params: { what: "logbook.one" },
    });
  });
});

describe("correcting a note", () => {
  it("needs a reason, keeps the earlier wording in the trail, and can be taken back", async () => {
    // The correction's stamp is the database's own clock, compared with the
    // application's at creation.
    await onDatabaseClock();
    const created = await createLogEntry(note(), manager, TODAY);
    const corrected = {
      id: created.id,
      day: toBusinessDay("2026-09-17"),
      kind: "DRIVER" as const,
      text: "The driver reported the accident the next morning.",
    };

    await expect(
      updateLogEntry({ ...corrected, reason: "  " }, manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });

    const updated = await updateLogEntry(
      { ...corrected, reason: "wrong day and kind" },
      manager,
      TODAY,
    );
    expect(updated).toMatchObject({
      day: toBusinessDay("2026-09-17"),
      kind: "DRIVER",
      text: corrected.text,
    });
    expect(updated.updatedAt.getTime()).toBeGreaterThan(created.updatedAt.getTime());

    const history = await trailOf("LogEntry", created.id);
    expect(history.map((event) => event.action)).toEqual(["CREATE", "UPDATE"]);
    const update = history[1]!;
    expect(update).toMatchObject({
      reason: "wrong day and kind",
      lineageId: created.id,
      before: { kind: "INCIDENT", text: created.text },
      after: { kind: "DRIVER", text: corrected.text },
    });

    await revertChange(update.id, "it was the eighteenth after all", manager);
    expect(await getLogEntry(created.id)).toMatchObject({
      day: DAY,
      kind: "INCIDENT",
      text: created.text,
    });
    const afterRevert = await trailOf("LogEntry", created.id);
    expect(afterRevert.map((event) => event.action)).toEqual(["CREATE", "UPDATE", "REVERT"]);
  });

  it("refuses a correction of a note that is not there, and one dated ahead", async () => {
    const created = await createLogEntry(note(), manager, TODAY);
    await expect(
      updateLogEntry({ ...note(), id: mutationId(), reason: "typo" }, manager, TODAY),
    ).rejects.toMatchObject({ params: { what: "logbook.one" } });
    const tomorrow = addDays(TODAY, 1);
    await expect(
      updateLogEntry(
        { ...note({ day: tomorrow }), id: created.id, reason: "typo" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate", params: { field: "day" } });
  });
});

describe("reading the logbook", () => {
  it("lists the newest day first, then the note written last, and pages without repeating", async () => {
    const first = await createLogEntry(
      note({ day: toBusinessDay("2026-09-10"), text: "first" }),
      manager,
      TODAY,
    );
    const second = await createLogEntry(
      note({ day: toBusinessDay("2026-09-12"), text: "second" }),
      manager,
      TODAY,
    );
    const third = await createLogEntry(
      note({ day: toBusinessDay("2026-09-12"), text: "third" }),
      manager,
      TODAY,
    );

    const all = await listLogEntries({ limit: 10 });
    expect(all.map((entry) => entry.id)).toEqual([third.id, second.id, first.id]);

    const page = await listLogEntries({ limit: 2 });
    expect(page.map((entry) => entry.id)).toEqual([third.id, second.id]);
    const next = await listLogEntries({ limit: 2, cursor: second.id });
    expect(next.map((entry) => entry.id)).toEqual([first.id]);
    const through = await listLogEntries({ limit: 10, through: second.id });
    expect(through.map((entry) => entry.id)).toEqual([third.id, second.id]);
  });

  it("pages across notes written in one instant without repeating or skipping one", async () => {
    // Frozen, not advancing: every note shares its day and its `createdAt` to
    // the millisecond, and only the identifier orders them.
    clockAt(new Date("2026-09-12T10:00:00.000Z"), { frozen: true });
    const today = TODAY;
    for (const text of ["one", "two", "three", "four", "five"]) {
      await createLogEntry(note({ day: toBusinessDay("2026-09-12"), text }), manager, today);
    }
    restoreClock();
    const stored = await db.logEntry.findMany({ select: { createdAt: true } });
    expect(new Set(stored.map((row) => row.createdAt.getTime())).size).toBe(1);

    const whole = (await listLogEntries({ limit: 10 })).map((entry) => entry.id);
    expect(whole).toHaveLength(5);
    for (const size of [1, 2, 3]) {
      const read: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await listLogEntries({ limit: size, ...(cursor ? { cursor } : {}) });
        read.push(...page.map((entry) => entry.id));
        if (page.length < size) break;
        cursor = page.at(-1)!.id;
      }
      expect(read).toEqual(whole);
    }
    // Read back from each note: the notes above it and itself, nearest first
    // kept when there are more than the limit.
    for (const [index, id] of whole.entries()) {
      const through = await listLogEntries({ limit: 10, through: id });
      expect(through.map((entry) => entry.id)).toEqual(whole.slice(0, index + 1));
      const bounded = await listLogEntries({ limit: 2, through: id });
      expect(bounded.map((entry) => entry.id)).toEqual(
        whole.slice(Math.max(0, index - 1), index + 1),
      );
    }
    expect(await listLogEntries({ limit: 10, through: crypto.randomUUID() })).toEqual([]);
  });

  it("narrows to a motorcycle, a driver, a day, a kind, or the words of the note", async () => {
    const five = await createMotorcycle({ number: 5 });
    const six = await createMotorcycle({ number: 6 });
    const rider = await createDriver("Lise Meitner");
    const onFive = await createLogEntry(
      note({ motorcycleId: five.id, driverId: rider.id, text: "Chain snapped on moto five" }),
      manager,
      TODAY,
    );
    const onSix = await createLogEntry(
      note({
        motorcycleId: six.id,
        kind: "MAINTENANCE",
        day: toBusinessDay("2026-09-19"),
        text: "Oil change",
      }),
      manager,
      TODAY,
    );
    const fleet = await createLogEntry(
      note({
        kind: "ADMIN",
        day: toBusinessDay("2026-09-19"),
        text: "Insurance renewed for the fleet",
      }),
      manager,
      TODAY,
    );

    const ids = (entries: { id: string }[]) => entries.map((entry) => entry.id);
    expect(ids(await listLogEntries({ limit: 10, motorcycleId: five.id }))).toEqual([onFive.id]);
    expect(ids(await listLogEntries({ limit: 10, driverId: rider.id }))).toEqual([onFive.id]);
    expect(ids(await listLogEntries({ limit: 10, day: toBusinessDay("2026-09-19") }))).toEqual([
      fleet.id,
      onSix.id,
    ]);
    expect(ids(await listLogEntries({ limit: 10, kind: "ADMIN" }))).toEqual([fleet.id]);
    expect(ids(await listLogEntries({ limit: 10, q: "  CHAIN " }))).toEqual([onFive.id]);
    expect(ids(await listLogEntries({ limit: 10, q: "renewed", kind: "INCIDENT" }))).toEqual([]);
  });

  it("names an anonymised driver's row with an empty name, for the screen to word", async () => {
    const rider = await createDriver("Barbara McClintock");
    const entry = await createLogEntry(note({ driverId: rider.id }), manager, TODAY);
    await db.driver.update({
      where: { id: rider.id },
      data: { name: "", phone: null, notes: null, anonymizedAt: new Date() },
    });
    expect((await getLogEntry(entry.id)).driver).toEqual({ id: rider.id, name: "" });
  });
});

describe("what the database refuses", () => {
  const row = (overrides: Partial<{ kind: string; text: string }> = {}) => ({
    day: businessDayToDate(DAY),
    kind: "INCIDENT",
    text: "Something happened.",
    createdById: managerId,
    ...overrides,
  });

  it("a kind outside the five the logbook knows", async () => {
    await expect(db.logEntry.create({ data: row({ kind: "GOSSIP" }) })).rejects.toThrow(
      /log_entries_kind_known/,
    );
  });

  it("a note that says nothing, or more than fits", async () => {
    await expect(db.logEntry.create({ data: row({ text: "   " }) })).rejects.toThrow(
      /log_entries_text_says_something/,
    );
    await expect(db.logEntry.create({ data: row({ text: "x".repeat(2001) }) })).rejects.toThrow(
      /log_entries_text_says_something/,
    );
    await expect(
      db.logEntry.create({ data: row({ text: "x".repeat(2000) }) }),
    ).resolves.toBeTruthy();
  });

  it("the application deleting a note", async () => {
    const entry = await createLogEntry(note(), manager, TODAY);
    await expect(db.logEntry.delete({ where: { id: entry.id } })).rejects.toThrow(
      /permission denied/i,
    );
    expect(await db.logEntry.count()).toBe(1);
  });

  it("an attachment documenting a note and something else at once", async () => {
    const entry = await createLogEntry(note(), manager, TODAY);
    const motorcycle = await createMotorcycle({ number: 7 });
    const attachment = (subject: Record<string, string>) => ({
      bucket: "b",
      objectKey: `2026-09/${DAY}/${mutationId()}.jpg`,
      contentType: "image/jpeg",
      sizeBytes: 10,
      capturedOn: businessDayToDate(DAY),
      clientMutationId: mutationId(),
      ...subject,
    });
    await expect(
      db.attachment.create({
        data: attachment({ logEntryId: entry.id, motorcycleId: motorcycle.id }),
      }),
    ).rejects.toThrow(/attachments_document_exactly_one_subject/);
    await expect(
      db.attachment.create({ data: attachment({ logEntryId: entry.id }) }),
    ).resolves.toMatchObject({ logEntryId: entry.id });
  });
});

describe("photographs on a note", () => {
  // A JPEG with no metadata, so the copy recorded is the file sent.
  const JPEG = plainJpeg(4000);
  const store = new FakeObjectStore();

  beforeAll(async () => {
    await store.start();
  });

  afterAll(async () => {
    await store.stop();
  });

  beforeEach(() => {
    store.reset();
  });

  it("are attached by the manager, read by a partner, and withdrawn by neither partner nor stranger", async () => {
    const partner = await createPartner();
    const entry = await createLogEntry(note(), manager, TODAY);

    // A partner reads the logbook; a photograph of it is the manager's to add.
    const theirs = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: JPEG.length, day: DAY },
      partner,
      new Date(),
    );
    expect(await store.upload(theirs.url, "image/jpeg", JPEG)).toBe(200);
    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: theirs.key,
          subject: { logEntryId: entry.id },
        },
        partner,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: JPEG.length, day: DAY },
      manager,
      new Date(),
    );
    expect(await store.upload(ticket.url, "image/jpeg", JPEG)).toBe(200);
    const { attachment, alreadyRecorded } = await confirmUpload(
      { clientMutationId: mutationId(), objectKey: ticket.key, subject: { logEntryId: entry.id } },
      manager,
      new Date(),
    );
    expect(alreadyRecorded).toBe(false);

    expect((await getLogEntry(entry.id)).attachments).toEqual([
      { id: attachment.id, fileName: null, contentType: "image/jpeg", sizeBytes: JPEG.length },
    ]);
    expect(await listAttachmentsFor({ logEntryId: entry.id }, partner, 10)).toHaveLength(1);
    expect(await viewUrl(attachment.id, partner)).toContain(attachment.objectKey);
    await expect(removeAttachment(attachment.id, partner)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await removeAttachment(attachment.id, manager);
    expect((await getLogEntry(entry.id)).attachments).toEqual([]);
  });

  it("are refused for a note that does not exist, before anything is copied", async () => {
    const ticket = await requestUpload(
      { contentType: "image/jpeg", sizeBytes: JPEG.length, day: DAY },
      manager,
      new Date(),
    );
    expect(await store.upload(ticket.url, "image/jpeg", JPEG)).toBe(200);
    await expect(
      confirmUpload(
        {
          clientMutationId: mutationId(),
          objectKey: ticket.key,
          subject: { logEntryId: mutationId() },
        },
        manager,
        new Date(),
      ),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND", params: { what: "logbook.one" } });
    expect(store.requests.filter((request) => request.method === "PUT")).toHaveLength(1);
  });
});
