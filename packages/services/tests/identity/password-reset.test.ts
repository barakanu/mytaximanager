import { enterActor, LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { BreakGlassRefused, resetPasswordAsOwner } from "@mtm/database/owner";
import {
  SIGN_IN_MAX_ATTEMPTS,
  TEMPORARY_PASSWORD_LIFETIME_MS,
  accountThrottleIdentity,
  hashSecret,
  hashSignInClientAddress,
  hashSignInIdentity,
  verifySecret,
} from "@mtm/platform/security";
import { changePassword, resetAccountPassword } from "../../src/identity/accounts/credentials";
import { deactivateAccount, eraseAccountPersonalData } from "../../src/identity/accounts/lifecycle";
import { listManagedAccounts, temporaryPasswordExpired } from "../../src/identity/accounts/lookup";
import { openSession, resolveSession } from "../../src/identity/sessions";
import { resolveTrustedDevice, setPin } from "../../src/identity/pin";
import { reserveSignInAttempt } from "../../src/identity/sign-in-limit";
import type { Actor } from "../../src/shared/actor";
import { signInWithPassword } from "../../src/identity/sign-in";
import {
  createUser,
  db,
  ownerConnectionString,
  resetDatabase,
  TEMPORARY_PASSWORD_SHAPE,
} from "../support/helpers";

/**
 * Getting an account back without erasing it.
 *
 * What has to hold: only an active manager can reset, and not their own
 * account; everything established under the old password is gone; the next
 * sign-in is flagged until the holder chooses a password of their own; and the
 * sole manager, whom nobody can reset from inside, has a way back that does the
 * same things.
 */

const PASSWORD = "the-original-password";
const PIN = "4821";

let managerId: string;
let partnerId: string;
const theManager = (): Actor => ({ id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID });
const thePartner = (): Actor => ({ id: partnerId, role: "PARTNER", fleetId: LEGACY_FLEET_ID });

async function account(
  username: string,
  role: "MANAGER" | "PARTNER",
  email: string | null = null,
): Promise<string> {
  return (await createUser({ role, username, email, password: PASSWORD })).id;
}

async function subscribeToPush(userId: string, endpoint: string): Promise<void> {
  await db.pushSubscription.create({
    data: { userId, endpoint: `https://push.example.com/${endpoint}`, p256dh: "p", auth: "a" },
  });
}

beforeEach(async () => {
  await resetDatabase();
  managerId = await account("franklin", "MANAGER");
  partnerId = await account("meitner", "PARTNER", "meitner@example.com");
});

describe("resetAccountPassword", () => {
  it("issues a temporary password and retires everything the old one opened", async () => {
    const { token } = await openSession(partnerId, { userAgent: "Partner phone" });
    const { deviceToken } = await setPin(thePartner(), PIN);
    const managerSession = await openSession(managerId, { userAgent: "Manager phone" });
    await subscribeToPush(partnerId, "partner-phone");
    await subscribeToPush(managerId, "manager-phone");
    enterActor(partnerId);
    await db.webAuthnCredential.create({
      data: {
        userId: partnerId,
        credentialId: "partner-passkey",
        publicKey: "cHVibGlj",
      },
    });

    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());

    expect(temporaryPassword).toMatch(TEMPORARY_PASSWORD_SHAPE);
    const partner = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    expect(await verifySecret(temporaryPassword, partner.passwordHash)).toBe(true);
    expect(await verifySecret(PASSWORD, partner.passwordHash)).toBe(false);
    expect(partner.mustChangePassword).toBe(true);
    expect(partner.pinHash).toBeNull();

    expect(await resolveSession(token)).toBeNull();
    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
    expect(await db.trustedDevice.count({ where: { userId: partnerId } })).toBe(0);
    // A phone somebody else may hold stops receiving the fleet's reminders.
    expect(await db.pushSubscription.count({ where: { userId: partnerId } })).toBe(0);
    // An authenticator enrolled under the old password must not outlive the reset.
    expect(await db.webAuthnCredential.count({ where: { userId: partnerId } })).toBe(0);
    // The manager doing it keeps their own session and subscription.
    expect(await resolveSession(managerSession.token)).not.toBeNull();
    expect(await db.pushSubscription.count({ where: { userId: managerId } })).toBe(1);

    const event = await db.auditEvent.findFirstOrThrow({ where: { action: "PASSWORD_RESET" } });
    expect(event.after).toMatchObject({ pushSubscriptionsRemoved: 1, passkeysRemoved: 1 });
    expect(
      await db.auditEvent.count({
        where: { action: "WEBAUTHN_REMOVED", entityId: partnerId },
      }),
    ).toBe(1);
  });

  it("records who reset whom, and nothing secret", async () => {
    await openSession(partnerId);
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());

    const events = await db.auditEvent.findMany({ where: { action: "PASSWORD_RESET" } });
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event).toMatchObject({ actorId: managerId, entityType: "User", entityId: partnerId });
    expect(event!.after).toMatchObject({
      mustChangePassword: true,
      sessionsClosed: 1,
      method: "manager",
    });
    const trail = JSON.stringify([event!.before, event!.after]);
    expect(trail).not.toContain(temporaryPassword);
    expect(trail).not.toContain("scrypt");
  });

  it("clears the sign-in window the holder spent trying to remember", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await signInWithPassword("meitner", "not-it");
      await signInWithPassword("meitner@example.com", "not-it-either");
    }
    const accountWindow = hashSignInIdentity(accountThrottleIdentity(partnerId));
    expect(await db.signInAttempt.count({ where: { identityHash: accountWindow } })).toBe(1);

    await resetAccountPassword(partnerId, theManager());
    expect(await db.signInAttempt.count({ where: { identityHash: accountWindow } })).toBe(0);
  });

  it("clears the window of the phone the holder guessed from", async () => {
    const phone = "198.51.100.23";
    for (let attempt = 0; attempt < SIGN_IN_MAX_ATTEMPTS; attempt += 1) {
      await signInWithPassword("meitner", "not-it", phone);
    }
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());

    expect(await signInWithPassword("meitner", temporaryPassword, phone)).toMatchObject({
      ok: true,
    });
  });

  it("lets one manager reset another", async () => {
    const secondManager = await account("hodgkin", "MANAGER");
    await expect(resetAccountPassword(secondManager, theManager())).resolves.toMatchObject({
      temporaryPassword: expect.stringMatching(TEMPORARY_PASSWORD_SHAPE),
    });
  });

  it("refuses a manager's own account", async () => {
    await expect(resetAccountPassword(managerId, theManager())).rejects.toMatchObject({
      messageKey: "settings.resetOwnPassword",
    });
    const manager = await db.user.findUniqueOrThrow({ where: { id: managerId } });
    expect(manager.mustChangePassword).toBe(false);
  });

  it("refuses a partner, and changes nothing", async () => {
    await expect(resetAccountPassword(managerId, thePartner())).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    const manager = await db.user.findUniqueOrThrow({ where: { id: managerId } });
    expect(manager.mustChangePassword).toBe(false);
    expect(await verifySecret(PASSWORD, manager.passwordHash)).toBe(true);
    expect(await db.auditEvent.count({ where: { action: "PASSWORD_RESET" } })).toBe(0);
  });

  it("refuses a manager whose own access was withdrawn", async () => {
    const other = await account("hodgkin", "MANAGER");
    await deactivateAccount(managerId, { id: other, role: "MANAGER", fleetId: LEGACY_FLEET_ID });
    await expect(resetAccountPassword(partnerId, theManager())).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("refuses an erased account", async () => {
    await deactivateAccount(partnerId, theManager());
    await eraseAccountPersonalData(partnerId, theManager());
    await expect(resetAccountPassword(partnerId, theManager())).rejects.toMatchObject({
      messageKey: "settings.accountErased",
    });
  });

  it("shows on the manager's list until the holder chooses a password", async () => {
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());
    const pending = (await listManagedAccounts(theManager())).find(
      (account) => account.id === partnerId,
    );
    expect(pending?.mustChangePassword).toBe(true);

    await changePassword(thePartner(), temporaryPassword, "a-password-of-my-own");
    const settled = (await listManagedAccounts(theManager())).find(
      (account) => account.id === partnerId,
    );
    expect(settled?.mustChangePassword).toBe(false);
  });
});

describe("signing in with a temporary password", () => {
  it("opens a session that says a password must be chosen", async () => {
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());

    const outcome = await signInWithPassword("meitner", temporaryPassword);
    expect(outcome).toMatchObject({ ok: true, userId: partnerId, mustChangePassword: true });

    const { token } = await openSession(partnerId);
    expect(await resolveSession(token)).toMatchObject({ id: partnerId, mustChangePassword: true });
  });

  it("is lifted by choosing a password, which closes the temporary session", async () => {
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());
    const { token } = await openSession(partnerId);

    await subscribeToPush(partnerId, "partner-phone");

    await changePassword(thePartner(), temporaryPassword, "a-password-of-my-own");

    const partner = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    expect(partner.mustChangePassword).toBe(false);
    expect(await resolveSession(token)).toBeNull();
    expect(await db.pushSubscription.count({ where: { userId: partnerId } })).toBe(0);
    expect(await signInWithPassword("meitner", "a-password-of-my-own")).toMatchObject({
      ok: true,
      mustChangePassword: false,
    });
    expect(await signInWithPassword("meitner", temporaryPassword)).toMatchObject({ ok: false });

    const changed = await db.auditEvent.findFirstOrThrow({ where: { action: "PASSWORD_CHANGED" } });
    expect(changed.before).toMatchObject({ mustChangePassword: true });
    expect(changed.after).toMatchObject({
      mustChangePassword: false,
      pushSubscriptionsRemoved: 1,
    });
  });

  it("is not lifted by 'changing' the temporary password to itself", async () => {
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());
    await expect(
      changePassword(thePartner(), temporaryPassword, temporaryPassword),
    ).rejects.toMatchObject({ messageKey: "validation.passwordUnchanged" });
    const partner = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    expect(partner.mustChangePassword).toBe(true);
  });

  it("cannot coexist with an unlock code — the database refuses it", async () => {
    await resetAccountPassword(partnerId, theManager());
    const pinHash = await hashSecret(PIN);
    const refusal = await db.user.update({ where: { id: partnerId }, data: { pinHash } }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(JSON.stringify(refusal, Object.getOwnPropertyNames(refusal ?? {}))).toContain(
      "users_temporary_password_has_no_pin",
    );

    // Once the holder has chosen a password, a code may be set again.
    await db.user.update({
      where: { id: partnerId },
      data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    });
    await expect(
      db.user.update({ where: { id: partnerId }, data: { pinHash } }),
    ).resolves.toBeTruthy();
  });
});

describe("a temporary password that nobody replaced", () => {
  async function expire(userId: string): Promise<void> {
    await db.user.update({
      where: { id: userId },
      data: { temporaryPasswordExpiresAt: new Date(Date.now() - 1_000) },
    });
  }

  it("expires 72 hours after it was issued", async () => {
    const before = Date.now();
    await resetAccountPassword(partnerId, theManager());
    const partner = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    const lifetime = partner.temporaryPasswordExpiresAt!.getTime() - before;
    expect(lifetime).toBeGreaterThanOrEqual(TEMPORARY_PASSWORD_LIFETIME_MS - 1_000);
    expect(lifetime).toBeLessThanOrEqual(TEMPORARY_PASSWORD_LIFETIME_MS + 5_000);
  });

  it("then opens nothing, and says so only to someone who knows it", async () => {
    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());
    const { token } = await openSession(partnerId);
    await expire(partnerId);

    expect(await signInWithPassword("meitner", "a-wrong-guess")).toMatchObject({
      messageKey: "auth.invalidCredentials",
    });
    expect(await signInWithPassword("meitner", temporaryPassword)).toEqual({
      ok: false,
      messageKey: "auth.temporaryPasswordExpired",
    });
    // The session it opened before it expired is good for nothing either.
    expect(await resolveSession(token)).toBeNull();
    await expect(
      changePassword(thePartner(), temporaryPassword, "a-password-of-my-own"),
    ).rejects.toMatchObject({ messageKey: "auth.temporaryPasswordExpired" });
  });

  it("is shown on the manager's list, and a new reset issues one that works", async () => {
    await resetAccountPassword(partnerId, theManager());
    await expire(partnerId);
    const listed = (await listManagedAccounts(theManager())).find(
      (account) => account.id === partnerId,
    );
    expect(listed?.temporaryPasswordExpiresAt!.getTime()).toBeLessThan(Date.now());
    // The list says it by the rule sign-in refuses on.
    expect(temporaryPasswordExpired(listed!, Date.now())).toBe(true);

    const { temporaryPassword } = await resetAccountPassword(partnerId, theManager());
    const renewed = (await listManagedAccounts(theManager())).find(
      (account) => account.id === partnerId,
    );
    expect(temporaryPasswordExpired(renewed!, Date.now())).toBe(false);
    expect(await signInWithPassword("meitner", temporaryPassword)).toMatchObject({ ok: true });
  });

  it("can owe a replacement without an expiry, and cannot be dated without the flag", async () => {
    // A password the holder chose is flagged with no lifetime. An expiry
    // without the flag would be a lifetime nothing reads.
    await db.user.update({ where: { id: partnerId }, data: { mustChangePassword: true } });
    const flagged = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    expect(flagged.mustChangePassword).toBe(true);
    expect(flagged.temporaryPasswordExpiresAt).toBeNull();

    await db.user.update({
      where: { id: partnerId },
      data: { mustChangePassword: false },
    });
    await expect(
      db.user.update({
        where: { id: partnerId },
        data: { temporaryPasswordExpiresAt: new Date() },
      }),
    ).rejects.toThrow(/users_temporary_password_expires/);
  });
});

describe("resetPasswordAsOwner (break-glass)", () => {
  it("does what a manager's reset does, for the account nobody can reset", async () => {
    const { token } = await openSession(managerId);
    const { deviceToken } = await setPin(theManager(), PIN);
    await subscribeToPush(managerId, "manager-phone");
    enterActor(managerId);
    await db.webAuthnCredential.create({
      data: {
        userId: managerId,
        credentialId: "manager-passkey",
        publicKey: "cHVibGlj",
      },
    });
    await reserveSignInAttempt("franklin");
    await signInWithPassword("franklin", "not-the-password");
    await signInWithPassword("franklin", "not-the-password", "198.51.100.23");
    // The handle's, the account's, and the account's and address's from that
    // phone; the address's own ceiling is not the account's to clear.
    expect(await db.signInAttempt.count()).toBe(4);

    const reset = await resetPasswordAsOwner(ownerConnectionString(), "  FRANKLIN ");

    expect(reset).toMatchObject({ userId: managerId, isActive: true });
    expect(reset.temporaryPassword).toMatch(TEMPORARY_PASSWORD_SHAPE);

    const manager = await db.user.findUniqueOrThrow({ where: { id: managerId } });
    expect(manager.mustChangePassword).toBe(true);
    expect(manager.temporaryPasswordExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(manager.pinHash).toBeNull();
    expect(await resolveSession(token)).toBeNull();
    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
    expect(await db.pushSubscription.count({ where: { userId: managerId } })).toBe(0);
    expect(await db.webAuthnCredential.count({ where: { userId: managerId } })).toBe(0);
    expect(await db.signInAttempt.count()).toBe(1);
    expect(
      await db.signInAttempt.count({
        where: { identityHash: hashSignInClientAddress("198.51.100.23") },
      }),
    ).toBe(1);

    expect(await signInWithPassword("franklin", reset.temporaryPassword)).toMatchObject({
      ok: true,
      mustChangePassword: true,
    });
  });

  it("finds an account by its address too, and writes an actorless audit event", async () => {
    await resetPasswordAsOwner(ownerConnectionString(), "meitner@example.com");

    const event = await db.auditEvent.findFirstOrThrow({ where: { action: "PASSWORD_RESET" } });
    expect(event).toMatchObject({ actorId: null, entityType: "User", entityId: partnerId });
    expect(event.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(event.after).toMatchObject({ mustChangePassword: true, method: "break-glass" });
  });

  it("refuses an identifier that names two accounts rather than picking one", async () => {
    // Only reachable by rows written around the application: one account's
    // handle spelled like another's address.
    await db.user.update({ where: { id: managerId }, data: { username: "meitner@example.com" } });

    await expect(
      resetPasswordAsOwner(ownerConnectionString(), "meitner@example.com"),
    ).rejects.toBeInstanceOf(BreakGlassRefused);
    expect(await db.auditEvent.count({ where: { action: "PASSWORD_RESET" } })).toBe(0);
  });

  it("refuses an unknown or erased account and changes nothing", async () => {
    await expect(resetPasswordAsOwner(ownerConnectionString(), "nobody")).rejects.toBeInstanceOf(
      BreakGlassRefused,
    );

    await deactivateAccount(partnerId, theManager());
    await eraseAccountPersonalData(partnerId, theManager());
    const erased = await db.user.findUniqueOrThrow({ where: { id: partnerId } });
    await expect(
      resetPasswordAsOwner(ownerConnectionString(), erased.username!),
    ).rejects.toBeInstanceOf(BreakGlassRefused);

    expect(await db.auditEvent.count({ where: { action: "PASSWORD_RESET" } })).toBe(0);
  });
});
