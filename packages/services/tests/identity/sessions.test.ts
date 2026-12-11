import type { AsyncLocalStorage } from "node:async_hooks";
import { runWithFleet } from "@mtm/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { digestOpaqueToken } from "@mtm/platform/security";
import {
  closeSession,
  listDeviceSessions,
  openSession,
  purgeExpiredSessions,
  resolveSession,
} from "../../src/identity/sessions";
import { signupFleet } from "../../src/identity/signup";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * The sessions opened against an account: what a cookie still opens, what a
 * browser is shown of its own sessions, and what the nightly purge takes.
 *
 * Opening one against a credential that changed underneath, and the connection
 * it records, are `sign-in.test.ts`, `pin.test.ts` and
 * `connection-history.test.ts`.
 */

const HOUR = 3_600_000;

beforeEach(resetDatabase);

/** Moves a session's clock: when it lapses, and when it was last seen. */
async function age(token: string, times: { expiresAt?: Date; lastSeenAt?: Date }): Promise<void> {
  await db.session.update({ where: { tokenHash: digestOpaqueToken(token) }, data: times });
}

describe("resolveSession", () => {
  it("opens for its token, and says who and how", async () => {
    const partner = await createUser({ role: "PARTNER", username: "meitner", locale: "en" });
    const { token } = await openSession(partner.id, { userAgent: "Phone" });

    expect(await resolveSession(token)).toMatchObject({
      id: partner.id,
      username: "meitner",
      role: "PARTNER",
      locale: "en",
      hasPin: false,
      mustChangePassword: false,
      hasTemporaryPassword: false,
      reauthenticatedAt: null,
    });
    expect(await resolveSession("a token nobody issued")).toBeNull();
  });

  it("tells an issued password from one the holder chose", async () => {
    const partner = await createUser({ role: "PARTNER" });
    await db.user.update({
      where: { id: partner.id },
      data: {
        mustChangePassword: true,
        temporaryPasswordExpiresAt: new Date(Date.now() + HOUR),
      },
    });
    const { token } = await openSession(partner.id);

    expect(await resolveSession(token)).toMatchObject({
      mustChangePassword: true,
      hasTemporaryPassword: true,
    });
  });

  it("is nothing once it has lapsed, and takes the row with it", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const { token } = await openSession(partner.id);
    await age(token, { expiresAt: new Date(Date.now() - 1_000) });

    expect(await resolveSession(token)).toBeNull();
    expect(await db.session.count()).toBe(0);
  });

  it("is nothing for an account whose access was withdrawn", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const { token } = await openSession(partner.id);
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });

    expect(await resolveSession(token)).toBeNull();
  });

  it("notes when it was last used, but not on every request", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const { token } = await openSession(partner.id);
    const lastSeen = async () =>
      (await db.session.findUniqueOrThrow({ where: { tokenHash: digestOpaqueToken(token) } }))
        .lastSeenAt;

    const recently = new Date(Date.now() - HOUR / 2);
    await age(token, { lastSeenAt: recently });
    await resolveSession(token);
    expect(await lastSeen()).toEqual(recently);

    const longAgo = new Date(Date.now() - 2 * HOUR);
    await age(token, { lastSeenAt: longAgo });
    await resolveSession(token);
    expect((await lastSeen()).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("resolveSession's bookkeeping", () => {
  // Removing a lapsed row and noting the last use are bookkeeping: a failure of
  // either never changes the answer, and is said in the log rather than
  // swallowed.
  it("still refuses a lapsed session after the expired purge runs", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const { token } = await openSession(partner.id);
    await age(token, { expiresAt: new Date(Date.now() - 1_000) });

    expect(await resolveSession(token)).toBeNull();
    expect(await db.session.count({ where: { tokenHash: digestOpaqueToken(token) } })).toBe(0);
  });

  it("still opens a session whose last use cannot be noted, and says so", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const { token } = await openSession(partner.id);
    await age(token, { lastSeenAt: new Date(Date.now() - 2 * HOUR) });
    vi.spyOn(db.session, "updateMany").mockRejectedValueOnce(new Error("connection lost"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(await resolveSession(token)).toMatchObject({ id: partner.id });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"session.touch.failed"'));
  });
});

describe("listDeviceSessions", () => {
  it("shows one's own open sessions, the most recently used first, and none that lapsed", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const other = await createUser({ role: "MANAGER" });
    const phone = await openSession(partner.id, { userAgent: "Phone" });
    const laptop = await openSession(partner.id, { userAgent: "Laptop" });
    const lapsed = await openSession(partner.id, { userAgent: "Old tablet" });
    await openSession(other.id, { userAgent: "Someone else's" });
    await age(phone.token, { lastSeenAt: new Date(Date.now() - 3 * HOUR) });
    await age(laptop.token, { lastSeenAt: new Date(Date.now() - HOUR) });
    await age(lapsed.token, { expiresAt: new Date(Date.now() - 1_000) });

    const sessions = await listDeviceSessions(partner);
    expect(sessions.map((session) => session.userAgent)).toEqual(["Laptop", "Phone"]);
  });
});

describe("closing and purging", () => {
  it("closes the one session a browser holds, and no other", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const here = await openSession(partner.id);
    const there = await openSession(partner.id);

    await closeSession(here.token);

    expect(await resolveSession(here.token)).toBeNull();
    expect(await resolveSession(there.token)).not.toBeNull();
  });

  it("closes once, and writes one departure, for a sign-out sent twice at once", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const here = await openSession(partner.id);

    // A double tap: both read the row, and the second finds it gone when it
    // comes to delete it. That one is not an error, and not a second sign-out.
    await Promise.all([closeSession(here.token), closeSession(here.token)]);
    await closeSession(here.token);

    expect(await resolveSession(here.token)).toBeNull();
    const departures = await db.auditEvent.findMany({ where: { action: "SIGN_OUT" } });
    expect(departures).toEqual([
      expect.objectContaining({ actorId: partner.id, actorRole: "PARTNER", entityId: partner.id }),
    ]);
  });

  it("purges the sessions whose device never came back, and keeps the live ones", async () => {
    const partner = await createUser({ role: "PARTNER" });
    const live = await openSession(partner.id);
    const gone = await openSession(partner.id);
    await age(gone.token, { expiresAt: new Date(Date.now() - 1_000) });

    expect(await purgeExpiredSessions()).toBe(1);
    expect(await resolveSession(live.token)).not.toBeNull();
    expect(await db.session.count()).toBe(1);
  });
});

describe("a session opened against a checked credential", () => {
  it("is refused to an account closed while the credential was compared", async () => {
    const partner = await createUser({ role: "PARTNER", email: "closed@test.local" });
    await db.user.update({ where: { id: partner.id }, data: { isActive: false } });

    await expect(
      openSession(partner.id, { expectedPasswordHash: partner.passwordHash }),
    ).rejects.toMatchObject({ messageKey: "auth.invalidCredentials" });
    expect(await db.session.count()).toBe(0);
  });
});

describe("a sign-in's connection", () => {
  it("is the fleet's it opens on, with the role held there, from a request that named nobody", async () => {
    // A fleet of its own: the suite's connections default to the first one.
    const opened = await signupFleet({
      name: "Quincy Founder",
      fleetName: "Quay cabs",
      username: "quincy-sessions",
      email: "quincy-sessions@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    // As the sign-in action runs: nobody signed in yet, so no fleet bound.
    const stores = globalThis as {
      __mtmFleetAls?: AsyncLocalStorage<string>;
      __mtmActorAls?: AsyncLocalStorage<string>;
    };
    await stores.__mtmFleetAls!.exit(() =>
      stores.__mtmActorAls!.exit(
        async () =>
          await openSession(opened.userId, { connection: { kind: "SIGN_IN", ipAddress: null } }),
      ),
    );
    // Read as that fleet: a connection is its fleet's to see.
    const connections = await runWithFleet(
      opened.fleetId,
      async () => await db.connectionEvent.findMany({ where: { userId: opened.userId } }),
    );
    expect(connections).toEqual([
      expect.objectContaining({
        kind: "SIGN_IN",
        fleetId: opened.fleetId,
        actorRole: "MANAGER_PARTNER",
      }),
    ]);
  });
});
