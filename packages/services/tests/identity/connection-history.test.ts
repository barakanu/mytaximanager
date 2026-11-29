import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "@mtm/domain/errors";
import { deactivateAccount, eraseAccountPersonalData } from "../../src/identity/accounts/lifecycle";
import { type ConnectionKind, listConnectionHistory } from "../../src/identity/connections";
import { openSession } from "../../src/identity/sessions";
import { asOwner, createUser, db, literal, resetDatabase } from "../support/helpers";

beforeEach(resetDatabase);

/** A sign-in or an unlock, as the actions open one: the session and its connection. */
async function connect(input: {
  userId: string;
  kind: ConnectionKind;
  ipAddress?: string | null;
  userAgent?: string;
}): Promise<void> {
  await openSession(input.userId, {
    userAgent: input.userAgent ?? null,
    connection: { kind: input.kind, ipAddress: input.ipAddress ?? null },
  });
}

describe("openSession", () => {
  it("records a sign-in when openSession names a connection kind", async () => {
    const manager = await createUser({ role: "MANAGER" });

    await openSession(manager.id, {
      userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0 Mobile",
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.40" },
    });

    const events = await listConnectionHistory(manager.id, manager);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "SIGN_IN",
      ipAddress: "203.0.113.40",
    });
    expect(events[0]?.userAgent).toContain("Android");
  });

  it("records an unlock with the address and no place", async () => {
    const manager = await createUser({ role: "MANAGER" });

    await openSession(manager.id, {
      userAgent: "Firefox on a phone",
      connection: { kind: "UNLOCK", ipAddress: "198.51.100.7" },
    });

    const [event] = await listConnectionHistory(manager.id, manager);
    expect(event).toMatchObject({
      kind: "UNLOCK",
      ipAddress: "198.51.100.7",
    });
  });

  it("does not record a connection when openSession only refreshes a cookie", async () => {
    const manager = await createUser({ role: "MANAGER" });

    await openSession(manager.id, { userAgent: "Chrome · macOS" });
    await openSession(manager.id);

    expect(await listConnectionHistory(manager.id, manager)).toEqual([]);
  });

  it("records nothing for a session refused because the credential changed", async () => {
    // The connection is written in the transaction that opens the session: a
    // sign-in that did not happen leaves no trace of having happened.
    const manager = await createUser({ role: "MANAGER" });
    await expect(
      openSession(manager.id, {
        expectedPasswordHash: "a digest the account no longer carries",
        connection: { kind: "SIGN_IN", ipAddress: "203.0.113.41" },
      }),
    ).rejects.toMatchObject({ messageKey: "auth.invalidCredentials" });

    expect(await listConnectionHistory(manager.id, manager)).toEqual([]);
    expect(await db.session.count()).toBe(0);
  });

  it("keeps the same bounded User-Agent on the session and the connection", async () => {
    const manager = await createUser({ role: "MANAGER" });
    const long = `  ${"Mozilla/5.0 ".repeat(40)}  `;
    await connect({
      userId: manager.id,
      kind: "SIGN_IN",
      ipAddress: "203.0.113.42",
      userAgent: long,
    });

    const [event] = await listConnectionHistory(manager.id, manager);
    const [session] = await db.session.findMany({ where: { userId: manager.id } });
    expect(event?.userAgent).toBe(long.trim().slice(0, 120).trimEnd());
    expect(session?.userAgent).toBe(event?.userAgent);
  });

  it("accepts a missing address and still stores the event", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await connect({
      userId: manager.id,
      kind: "SIGN_IN",
      ipAddress: null,
      userAgent: "curl/8",
    });

    const [event] = await listConnectionHistory(manager.id, manager);
    expect(event).toMatchObject({
      kind: "SIGN_IN",
      ipAddress: null,
      userAgent: "curl/8",
    });
  });
});

describe("listConnectionHistory", () => {
  it("lets a manager read another account's history", async () => {
    const manager = await createUser({ role: "MANAGER" });
    const partner = await createUser({ role: "PARTNER" });
    await connect({
      userId: partner.id,
      kind: "SIGN_IN",
      ipAddress: "203.0.113.9",
      userAgent: "Safari",
    });

    const events = await listConnectionHistory(partner.id, manager);
    expect(events).toHaveLength(1);
    expect(events[0]?.ipAddress).toBe("203.0.113.9");
  });

  it("refuses a partner reading someone else's history", async () => {
    const manager = await createUser({ role: "MANAGER" });
    const partner = await createUser({ role: "PARTNER" });
    await connect({
      userId: manager.id,
      kind: "SIGN_IN",
      ipAddress: "203.0.113.1",
    });

    await expect(listConnectionHistory(manager.id, partner)).rejects.toBeInstanceOf(AppError);
  });

  it("refuses a history for an account that does not exist", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await expect(
      listConnectionHistory("00000000-0000-7000-8000-000000000099", manager),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe("scrub on erasure", () => {
  it("clears personal fields and keeps the moment", async () => {
    const manager = await createUser({ role: "MANAGER" });
    const partner = await createUser({ role: "PARTNER" });
    await connect({
      userId: partner.id,
      kind: "SIGN_IN",
      ipAddress: "203.0.113.55",
      userAgent: "Chrome",
    });

    await deactivateAccount(partner.id, manager);
    await eraseAccountPersonalData(partner.id, manager);

    const events = await listConnectionHistory(partner.id, manager);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "SIGN_IN",
      ipAddress: null,
      userAgent: null,
    });
    expect(events[0]?.occurredAt).toBeInstanceOf(Date);
  });

  it("refuses deleting a connection event even as the owner", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await connect({
      userId: manager.id,
      kind: "SIGN_IN",
      ipAddress: "203.0.113.2",
    });
    const [event] = await db.connectionEvent.findMany({ where: { userId: manager.id } });
    expect(event).toBeDefined();

    await expect(
      asOwner(`DELETE FROM connection_events WHERE id = ${literal(event!.id)}`),
    ).rejects.toThrow(/cannot be deleted/i);
  });
});
