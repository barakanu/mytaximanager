import { beforeEach, describe, expect, it } from "vitest";
import { listActivity } from "../../src/audit/activity";
import { openSession } from "../../src/identity/sessions";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  resetDatabase,
} from "../support/helpers";

beforeEach(resetDatabase);

async function audit(input: {
  actorId?: string | null;
  action?: string;
  entityType: string;
  entityId: string;
  occurredAt: Date;
  after?: object;
}): Promise<void> {
  await db.auditEvent.create({
    data: {
      actorId: input.actorId ?? null,
      action: input.action ?? "CREATE",
      entityType: input.entityType,
      entityId: input.entityId,
      occurredAt: input.occurredAt,
      ...(input.after ? { after: input.after } : {}),
    },
  });
}

describe("listActivity", () => {
  it("refuses a partner", async () => {
    const partner = await createPartner();
    await expect(listActivity(partner, { limit: 10 })).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("merges audits and connections, newest first", async () => {
    const manager = await createManager();
    const motorcycle = await createMotorcycle();
    const earlier = new Date("2020-01-15T10:00:00.000Z");

    await audit({
      actorId: manager.id,
      entityType: "Motorcycle",
      entityId: motorcycle.id,
      occurredAt: earlier,
    });
    await openSession(manager.id, {
      userAgent: "Phone",
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.10" },
    });

    const events = await listActivity(manager, { limit: 10 });
    expect(new Set(events.map((event) => event.kind))).toEqual(new Set(["connection", "audit"]));
    expect(events.find((event) => event.kind === "connection")).toMatchObject({
      kind: "connection",
      connectionKind: "SIGN_IN",
      accountId: manager.id,
      actor: { id: manager.id },
    });
    expect(events.find((event) => event.kind === "audit")).toMatchObject({
      kind: "audit",
      action: "CREATE",
      entityType: "Motorcycle",
      entityId: motorcycle.id,
    });
    const connection = events.find((event) => event.kind === "connection")!;
    const motorcycleCreated = events.find((event) => event.kind === "audit")!;
    expect(connection.occurredAt.getTime()).toBeGreaterThan(motorcycleCreated.occurredAt.getTime());
    expect(events[0]?.id).toBe(connection.id);
  });

  it("keeps books to money acts and drops connections", async () => {
    const manager = await createManager();
    const motorcycle = await createMotorcycle();
    await audit({
      actorId: manager.id,
      entityType: "Motorcycle",
      entityId: motorcycle.id,
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      entityType: "Revenue",
      entityId: "11111111-1111-7111-8111-111111111111",
      occurredAt: new Date("2026-10-03T11:00:00.000Z"),
    });
    await openSession(manager.id, {
      connection: { kind: "UNLOCK", ipAddress: "203.0.113.11" },
    });

    const events = await listActivity(manager, { limit: 10, scope: "books" });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "audit", entityType: "Revenue", action: "CREATE" });
  });

  it("keeps openings out of the books, the fleet and access", async () => {
    const manager = await createManager();
    await audit({
      actorId: manager.id,
      action: "VIEW",
      entityType: "Driver",
      entityId: "55555555-5555-7555-8555-555555555555",
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
      after: { path: "/drivers/55555555-5555-7555-8555-555555555555" },
    });
    await audit({
      actorId: manager.id,
      entityType: "Revenue",
      entityId: "11111111-1111-7111-8111-111111111111",
      occurredAt: new Date("2026-10-03T11:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      entityType: "Driver",
      entityId: "55555555-5555-7555-8555-555555555555",
      occurredAt: new Date("2026-10-03T12:00:00.000Z"),
    });
    // An account's page opened: an opening, though its row names a User.
    await audit({
      actorId: manager.id,
      action: "VIEW",
      entityType: "User",
      entityId: manager.id,
      occurredAt: new Date("2026-10-03T13:00:00.000Z"),
      after: { path: `/settings/accounts/${manager.id}` },
    });

    const books = await listActivity(manager, { limit: 10, scope: "books" });
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({ kind: "audit", action: "CREATE", entityType: "Revenue" });

    const fleet = await listActivity(manager, { limit: 10, scope: "fleet" });
    expect(fleet).toHaveLength(1);
    expect(fleet[0]).toMatchObject({ kind: "audit", action: "CREATE", entityType: "Driver" });

    const access = await listActivity(manager, { limit: 10, scope: "access" });
    expect(access).toHaveLength(0);

    const all = await listActivity(manager, { limit: 10 });
    const openings = all.filter((event) => event.kind === "audit" && event.action === "VIEW");
    expect(openings.map((event) => event.kind === "audit" && event.viewPath)).toEqual([
      `/settings/accounts/${manager.id}`,
      "/drivers/55555555-5555-7555-8555-555555555555",
    ]);
  });

  it("keeps access to connections, account acts, exports and refusals", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    await audit({
      actorId: manager.id,
      entityType: "Motorcycle",
      entityId: "22222222-2222-7222-8222-222222222222",
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      action: "PASSWORD_RESET",
      entityType: "User",
      entityId: partner.id,
      occurredAt: new Date("2026-10-03T11:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      action: "EXPORT",
      entityType: "Screen",
      entityId: "export:journal",
      occurredAt: new Date("2026-10-03T11:30:00.000Z"),
      after: { dataset: "journal" },
    });
    await audit({
      action: "SIGN_IN_FAILED",
      entityType: "User",
      entityId: partner.id,
      occurredAt: new Date("2026-10-03T11:45:00.000Z"),
      after: { result: "mismatch" },
    });
    // Unguarded: no credential was compared, and the role is copied all the same.
    await openSession(partner.id, {
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.12" },
    });

    const events = await listActivity(manager, { limit: 10, scope: "access" });
    expect(events.map((event) => event.kind).sort()).toEqual([
      "audit",
      "audit",
      "audit",
      "connection",
    ]);
    // The account an act was for is named beside its actor; a refusal has only that.
    expect(
      events.find((event) => event.kind === "audit" && event.action === "PASSWORD_RESET"),
    ).toMatchObject({
      entityId: partner.id,
      actor: { id: manager.id },
      account: { id: partner.id, name: partner.name },
    });
    expect(events.find((event) => event.kind === "connection")).toMatchObject({
      actorRole: "PARTNER",
    });
    expect(
      events.find((event) => event.kind === "audit" && event.action === "EXPORT"),
    ).toMatchObject({
      exportDataset: "journal",
    });
    expect(
      events.find((event) => event.kind === "audit" && event.action === "SIGN_IN_FAILED"),
    ).toMatchObject({
      refusalResult: "mismatch",
      actor: null,
      actorRole: null,
      account: { id: partner.id, name: partner.name },
    });
  });

  it("keeps the fleet to fleet changes and drops connections", async () => {
    const manager = await createManager();
    await audit({
      actorId: manager.id,
      entityType: "Motorcycle",
      entityId: "22222222-2222-7222-8222-222222222222",
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      entityType: "Revenue",
      entityId: "11111111-1111-7111-8111-111111111111",
      occurredAt: new Date("2026-10-03T11:00:00.000Z"),
    });
    await openSession(manager.id, {
      connection: { kind: "UNLOCK", ipAddress: "203.0.113.11" },
    });

    const events = await listActivity(manager, { limit: 10, scope: "fleet" });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "audit",
      entityType: "Motorcycle",
      action: "CREATE",
    });
  });

  it("narrows to one person as actor, subject or connection", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    await audit({
      actorId: manager.id,
      entityType: "Task",
      entityId: "33333333-3333-7333-8333-333333333333",
      occurredAt: new Date("2026-10-03T09:00:00.000Z"),
    });
    await audit({
      actorId: manager.id,
      action: "DEACTIVATE",
      entityType: "User",
      entityId: partner.id,
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
    });
    await openSession(partner.id, {
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.13" },
    });

    const events = await listActivity(manager, { limit: 10, personId: partner.id });
    expect(events).toHaveLength(2);
    expect(events.some((event) => event.kind === "connection")).toBe(true);
    expect(events.some((event) => event.kind === "audit" && event.action === "DEACTIVATE")).toBe(
      true,
    );
  });

  it("pages from a cursor and resumes through it", async () => {
    const manager = await createManager();
    const times = [
      new Date("2026-10-03T10:00:00.000Z"),
      new Date("2026-10-03T11:00:00.000Z"),
      new Date("2026-10-03T12:00:00.000Z"),
    ];
    for (const [index, occurredAt] of times.entries()) {
      await audit({
        actorId: manager.id,
        entityType: "LogEntry",
        entityId: `44444444-4444-7444-8444-44444444444${index}`,
        occurredAt,
      });
    }

    const first = await listActivity(manager, { limit: 2 });
    expect(first).toHaveLength(2);
    expect(first.map((event) => event.occurredAt.toISOString())).toEqual([
      times[2]!.toISOString(),
      times[1]!.toISOString(),
    ]);

    const next = await listActivity(manager, { limit: 2, cursor: first[1]!.id });
    expect(next).toHaveLength(1);
    expect(next[0]?.occurredAt.toISOString()).toBe(times[0]!.toISOString());

    const through = await listActivity(manager, { limit: 10, through: first[1]!.id });
    expect(through.map((event) => event.occurredAt.toISOString())).toEqual([
      times[2]!.toISOString(),
      times[1]!.toISOString(),
    ]);
  });

  it("keeps the rows nearest `through` when there are more than the limit above it", async () => {
    const manager = await createManager();
    const times = [
      new Date("2020-01-15T10:00:00.000Z"),
      new Date("2020-01-15T11:00:00.000Z"),
      new Date("2020-01-15T12:00:00.000Z"),
    ];
    for (const [index, occurredAt] of times.entries()) {
      await audit({
        actorId: manager.id,
        entityType: "LogEntry",
        entityId: `66666666-6666-7666-8666-66666666666${index}`,
        occurredAt,
      });
    }
    // The other stream too, and newer than every act: the first row left off.
    await openSession(manager.id, {
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.14" },
    });

    const all = await listActivity(manager, { limit: 10 });
    expect(all.map((event) => event.kind)).toEqual(["connection", "audit", "audit", "audit"]);

    // The run that ends on `through`, unbroken: the newest are what is left
    // off, or the page after it would follow a gap.
    const oldest = all.at(-1)!;
    const window = await listActivity(manager, { limit: 2, through: oldest.id });
    expect(window.map((event) => event.occurredAt.toISOString())).toEqual([
      times[1]!.toISOString(),
      times[0]!.toISOString(),
    ]);

    const acrossStreams = await listActivity(manager, { limit: 3, through: all[1]!.id });
    expect(acrossStreams.map((event) => event.id)).toEqual([all[0]!.id, all[1]!.id]);

    const afterConnection = await listActivity(manager, { limit: 10, cursor: all[0]!.id });
    expect(afterConnection.map((event) => event.id)).toEqual(all.slice(1).map((event) => event.id));
  });

  it("orders two acts of one moment by id, and names an export's dataset", async () => {
    const manager = await createManager();
    const at = new Date("2026-10-03T10:00:00.000Z");
    await audit({
      actorId: manager.id,
      action: "EXPORT",
      entityType: "Screen",
      entityId: "export:journal",
      occurredAt: at,
      after: { dataset: "journal" },
    });
    await audit({
      actorId: manager.id,
      action: "EXPORT",
      entityType: "Screen",
      entityId: "export:debts",
      occurredAt: at,
      after: {},
    });

    const events = await listActivity(manager, { limit: 10 });
    expect(events).toHaveLength(2);
    expect(
      events.every(
        (event) => event.kind === "audit" && event.occurredAt.getTime() === at.getTime(),
      ),
    ).toBe(true);
    const named = events.find(
      (event) => event.kind === "audit" && event.exportDataset === "journal",
    );
    const unnamed = events.find((event) => event.kind === "audit" && event.exportDataset === null);
    expect(named).toMatchObject({ action: "EXPORT" });
    expect(unnamed).toMatchObject({ action: "EXPORT", entityId: "export:debts" });
  });

  it("returns nothing for a cursor that names no row", async () => {
    const manager = await createManager();
    await audit({
      actorId: manager.id,
      entityType: "Task",
      entityId: "55555555-5555-7555-8555-555555555555",
      occurredAt: new Date("2026-10-03T10:00:00.000Z"),
    });
    expect(
      await listActivity(manager, {
        limit: 10,
        cursor: "a:aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa",
      }),
    ).toEqual([]);
  });
});
