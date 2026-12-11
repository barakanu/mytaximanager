import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, LOCALES } from "@mtm/platform/i18n";
import { changePassword } from "../../src/identity/accounts/credentials";
import { setLocalePreference } from "../../src/identity/preferences";
import { closeAllSessions, openSession, revokeDeviceSession } from "../../src/identity/sessions";
import { clearPin, forgetDevice, setPin } from "../../src/identity/pin";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * What an account's credentials, sessions and preferences leave in the trail.
 *
 * Each change a reader has to be able to reconstruct — who rotated a
 * credential, which browser stopped being trusted, which session was closed —
 * leaves an event. Each assertion also pins down what must *not* be recorded:
 * the trail cannot be edited or deleted, so a secret, a User-Agent or a name
 * written into it outlives the rotation or the erasure it describes.
 */

beforeEach(resetDatabase);

async function eventsFor(entityId: string) {
  return db.auditEvent.findMany({ where: { entityId }, orderBy: { occurredAt: "asc" } });
}

const PASSWORD = "correct horse battery staple";

/** A manager who can type their password again, as these acts ask. */
function createSignedInManager(email: string) {
  return createUser({ role: "MANAGER", email, password: PASSWORD });
}

describe("credentials", () => {
  it("records a password change without recording the password", async () => {
    const manager = await createSignedInManager("rotate@test.local");
    await setPin(manager, "1234", "Test browser");

    await changePassword(manager, PASSWORD, "an entirely different phrase");

    const actions = (await eventsFor(manager.id)).map((event) => event.action);
    expect(actions).toEqual(["PIN_SET", "PASSWORD_CHANGED"]);

    const changed = (await eventsFor(manager.id))[1]!;
    expect(changed.before).toMatchObject({ hadPin: true });
    expect(changed.after).toMatchObject({ hadPin: false, devicesForgotten: 1 });

    const serialised = JSON.stringify([changed.before, changed.after]);
    expect(serialised).not.toContain(PASSWORD);
    expect(serialised).not.toContain("1234");
    expect(serialised).not.toContain("scrypt");
  });

  it("records clearing the code and the devices that went with it", async () => {
    const manager = await createSignedInManager("clear@test.local");
    await setPin(manager, "4321", "Test browser");

    await clearPin(manager);

    const cleared = (await eventsFor(manager.id))[1]!;
    expect(cleared.action).toBe("PIN_CLEARED");
    expect(cleared.after).toMatchObject({ hasPin: false, devicesForgotten: 1 });
  });

  it("records a device the throttle distrusted, with no actor", async () => {
    const manager = await createSignedInManager("locked@test.local");
    const { deviceToken } = await setPin(manager, "5678", "Old phone");

    // No actor: nobody chose this, the throttle did.
    await forgetDevice(deviceToken, null);

    const forgotten = (await eventsFor(manager.id))[1]!;
    expect(forgotten.action).toBe("DEVICE_FORGOTTEN");
    expect(forgotten.actorId).toBeNull();
    // That there was a label, never the label: it is a User-Agent string, and
    // an erasure can empty `trusted_devices` but can never touch this trail.
    expect(forgotten.before).toMatchObject({ hadDeviceLabel: true });
    expect(JSON.stringify(forgotten.before)).not.toContain("Old phone");
  });
});

describe("sessions", () => {
  it("records revoking one session, without naming the browser", async () => {
    const manager = await createSignedInManager("revoke@test.local");
    await openSession(manager.id, { userAgent: "Firefox on a laptop" });
    const session = (await db.session.findMany({ where: { userId: manager.id } }))[0]!;

    await revokeDeviceSession(manager, session.id);

    const event = (await eventsFor(manager.id))[0]!;
    expect(event.action).toBe("SESSION_REVOKED");
    expect(event.before).toMatchObject({ sessionId: session.id, hadUserAgent: true });
    expect(JSON.stringify(event.before)).not.toContain("Firefox on a laptop");
    expect(await db.session.count({ where: { userId: manager.id } })).toBe(0);
  });

  it("records signing out everywhere with a count", async () => {
    const manager = await createSignedInManager("everywhere@test.local");
    await openSession(manager.id, { userAgent: "Phone" });
    await openSession(manager.id, { userAgent: "Laptop" });
    await db.pushSubscription.create({
      data: {
        userId: manager.id,
        endpoint: "https://push.example.com/lost-phone",
        p256dh: "p",
        auth: "a",
      },
    });

    await closeAllSessions(manager);

    const event = (await eventsFor(manager.id))[0]!;
    expect(event.action).toBe("SESSIONS_CLOSED");
    expect(event.after).toMatchObject({ sessionsClosed: 2, pushSubscriptionsRemoved: 1 });
    // The control somebody reaches for after losing a phone: the phone must
    // stop receiving the evening's reminders too, not only stop getting in.
    expect(await db.pushSubscription.count({ where: { userId: manager.id } })).toBe(0);
  });

  it("says nothing about a session that was not theirs to revoke", async () => {
    const owner = await createSignedInManager("owner@test.local");
    const other = await createSignedInManager("other@test.local");
    await openSession(owner.id, { userAgent: "Phone" });
    const session = (await db.session.findMany({ where: { userId: owner.id } }))[0]!;

    await revokeDeviceSession(other, session.id);

    expect(await db.auditEvent.count()).toBe(0);
    expect(await db.session.count({ where: { userId: owner.id } })).toBe(1);
  });
});

describe("preferences", () => {
  // The account starts in the configured language; the change is to the other.
  const other = LOCALES.find((locale) => locale !== DEFAULT_LOCALE)!;

  it("records a language change", async () => {
    const manager = await createSignedInManager("locale@test.local");

    await setLocalePreference(manager, other);

    const event = (await eventsFor(manager.id))[0]!;
    expect(event.action).toBe("UPDATE");
    expect(event.before).toMatchObject({ locale: DEFAULT_LOCALE });
    expect(event.after).toMatchObject({ locale: other });
  });

  it("says nothing when the language did not change", async () => {
    const manager = await createSignedInManager("same-locale@test.local");
    await setLocalePreference(manager, DEFAULT_LOCALE);
    expect(await db.auditEvent.count()).toBe(0);
  });
});
