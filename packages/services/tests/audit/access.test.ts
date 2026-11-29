import { afterEach, describe, expect, it } from "vitest";
import {
  UNKNOWN_ACCOUNT,
  recordExport,
  recordPageView,
  scrubAuditOrigin,
} from "../../src/audit/access";
import { recordAuditEvent } from "../../src/audit/events";
import { listEntityHistory } from "../../src/audit/history";
import { provideAuditOrigin } from "../../src/audit/origin";
import { signInWithPassword } from "../../src/identity/sign-in";
import { createDriver, createManager, createPartner, db, resetDatabase } from "../support/helpers";

/**
 * Opening a screen and being refused at the door leave a row, and erasure
 * clears only the address and the device.
 */

afterEach(() => provideAuditOrigin(null));

describe("access on the trail", () => {
  it("records who opened a fiche, in the role they held, from where", async () => {
    await resetDatabase();
    const manager = await createManager();
    const driver = await createDriver();
    provideAuditOrigin(() => ({ ipAddress: "203.0.113.20", userAgent: "Phone" }));

    await recordPageView(manager, `/drivers/${driver.id}`);

    const view = await db.auditEvent.findFirstOrThrow({ where: { action: "VIEW" } });
    expect(view).toMatchObject({
      actorId: manager.id,
      actorRole: "MANAGER",
      entityType: "Driver",
      entityId: driver.id,
      ipAddress: "203.0.113.20",
      userAgent: "Phone",
    });
    expect(await listEntityHistory("Driver", driver.id, manager, 20)).toEqual([]);

    await db.$transaction((tx) => scrubAuditOrigin(tx, manager.id));
    const cleared = await db.auditEvent.findFirstOrThrow({ where: { id: view.id } });
    expect(cleared.ipAddress).toBeNull();
    expect(cleared.userAgent).toBeNull();
    expect(cleared.actorId).toBe(manager.id);
    expect(cleared.action).toBe("VIEW");
  });

  it("clears, on erasure, what an act no one signed for kept of that account's browser", async () => {
    await resetDatabase();
    const manager = await createManager();
    const partner = await createPartner();
    provideAuditOrigin(() => ({ ipAddress: "203.0.113.24", userAgent: "Phone" }));

    // A device of theirs forgotten from the unlock screen: no actor, their browser.
    await db.$transaction((tx) =>
      recordAuditEvent(tx, {
        action: "DEVICE_FORGOTTEN",
        entityType: "User",
        entityId: partner.id,
      }),
    );
    // The manager's act on their account is the manager's, and keeps the manager's.
    await db.$transaction((tx) =>
      recordAuditEvent(tx, {
        actorId: manager.id,
        action: "PASSWORD_RESET",
        entityType: "User",
        entityId: partner.id,
      }),
    );

    await db.$transaction((tx) => scrubAuditOrigin(tx, partner.id));

    const forgotten = await db.auditEvent.findFirstOrThrow({
      where: { action: "DEVICE_FORGOTTEN" },
    });
    expect(forgotten).toMatchObject({ ipAddress: null, userAgent: null, entityId: partner.id });
    const reset = await db.auditEvent.findFirstOrThrow({ where: { action: "PASSWORD_RESET" } });
    expect(reset).toMatchObject({ ipAddress: "203.0.113.24", userAgent: "Phone" });
  });

  it("records a refused sign-in without the text that was typed or the password", async () => {
    await resetDatabase();
    const manager = await createManager("holder@test.local");
    provideAuditOrigin(() => ({ ipAddress: "203.0.113.21", userAgent: "Phone" }));

    await signInWithPassword("no-such-person", "not-the-password");
    await signInWithPassword("holder@test.local", "not-the-password");

    const rows = await db.auditEvent.findMany({
      where: { action: "SIGN_IN_FAILED" },
      orderBy: { occurredAt: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      actorId: null,
      entityId: UNKNOWN_ACCOUNT,
      after: { result: "unknown" },
      ipAddress: "203.0.113.21",
    });
    // The account named is the subject: a stranger's guess is not the holder's act.
    expect(rows[1]).toMatchObject({
      actorId: null,
      actorRole: null,
      entityId: manager.id,
      after: { result: "mismatch" },
    });
    const stored = JSON.stringify(rows);
    expect(stored).not.toContain("no-such-person");
    expect(stored).not.toContain("holder@test.local");
    expect(stored).not.toContain("not-the-password");
  });

  it("records an export before any byte leaves, and an explicit address wins", async () => {
    await resetDatabase();
    const manager = await createManager();
    provideAuditOrigin(async () => ({ ipAddress: "203.0.113.22", userAgent: "Phone" }));

    await recordExport(manager, {
      entityType: "Screen",
      entityId: "export:journal",
      dataset: "journal",
      from: "2026-10-01",
      to: "2026-10-09",
    });
    await recordExport(manager, { entityType: "User", entityId: manager.id, kind: "user" });
    await db.$transaction((tx) =>
      recordAuditEvent(tx, {
        actorId: manager.id,
        action: "EXPORT",
        entityType: "Screen",
        entityId: "export:debts",
        // Named by the caller, and bounded all the same.
        ipAddress: " 203.0.113.30 ",
        userAgent: `Desk${" ".repeat(200)}x`,
      }),
    );

    const rows = await db.auditEvent.findMany({
      where: { action: "EXPORT" },
      orderBy: { occurredAt: "asc" },
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      actorRole: "MANAGER",
      entityId: "export:journal",
      ipAddress: "203.0.113.22",
      after: { dataset: "journal", from: "2026-10-01", to: "2026-10-09" },
    });
    expect(rows[1]).toMatchObject({
      entityType: "User",
      entityId: manager.id,
      after: { kind: "user" },
    });
    expect(rows[2]).toMatchObject({ ipAddress: "203.0.113.30", userAgent: "Desk" });
  });

  it("gives a change the actor's role and the request's origin, read at the write", async () => {
    await resetDatabase();
    const manager = await createManager();
    const driver = await createDriver();
    let reads = 0;
    provideAuditOrigin(async () => {
      reads += 1;
      return { ipAddress: " 203.0.113.23 ", userAgent: "x".repeat(300) };
    });

    // The origin is asked when the row is written, not when it was named: a
    // source named before the request it serves still answers for it.
    expect(reads).toBe(0);
    await db.$transaction((tx) =>
      recordAuditEvent(tx, {
        actorId: manager.id,
        action: "UPDATE",
        entityType: "Driver",
        entityId: driver.id,
        reason: "a change",
      }),
    );
    await db.$transaction((tx) =>
      recordAuditEvent(tx, { action: "CREATE", entityType: "Driver", entityId: driver.id }),
    );

    expect(reads).toBe(2);
    const change = await db.auditEvent.findFirstOrThrow({
      where: { entityId: driver.id, action: "UPDATE" },
    });
    expect(change).toMatchObject({ actorRole: "MANAGER", ipAddress: "203.0.113.23" });
    expect(change.userAgent).toHaveLength(120);
    const unattributed = await db.auditEvent.findFirstOrThrow({
      where: { entityId: driver.id, action: "CREATE" },
    });
    expect(unattributed).toMatchObject({
      actorId: null,
      actorRole: null,
      ipAddress: "203.0.113.23",
    });

    provideAuditOrigin(null);
    await db.$transaction((tx) =>
      recordAuditEvent(tx, { action: "DEACTIVATE", entityType: "Driver", entityId: driver.id }),
    );
    const noRequest = await db.auditEvent.findFirstOrThrow({
      where: { entityId: driver.id, action: "DEACTIVATE" },
    });
    expect(noRequest).toMatchObject({ ipAddress: null, userAgent: null });
  });
});
