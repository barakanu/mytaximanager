import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGN_IN_MAX_ATTEMPTS,
  exhaustCredentialAdmissionForTests,
  hashSignInClientAddress,
} from "@mtm/platform/security";
import { changePassword } from "../../src/identity/accounts/credentials";
import { deactivateAccount } from "../../src/identity/accounts/lifecycle";
import { closeAllSessions, openSession } from "../../src/identity/sessions";
import { TRUSTED_DEVICE_MFA_DAYS } from "@mtm/domain";
import {
  clearPin,
  forgetDevice,
  forgetTrustedDeviceById,
  listTrustedDevices,
  resolveTrustedDevice,
  setPin,
  touchTrustedDeviceMfa,
  unlockWithPin,
} from "../../src/identity/pin";
import type { Actor } from "../../src/shared/actor";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * Unlocking with a short code.
 *
 * The property that matters is that neither half is worth anything alone: the
 * device marker without the code, or the code without the marker, must both
 * fail. Everything else here is about the ways a marker has to disappear.
 */

const PASSWORD = "correct-horse-battery";
const PIN = "4821";
const ADDRESS = "203.0.113.7";

let userId: string;
const holder = (): Actor => ({ id: userId, role: "MANAGER", fleetId: LEGACY_FLEET_ID });

async function manager(username: string): Promise<string> {
  return (await createUser({ role: "MANAGER", username, name: "Test manager", password: PASSWORD }))
    .id;
}

beforeEach(async () => {
  await resetDatabase();
  userId = await manager("unlocker");
});

describe("setting a code", () => {
  it("trusts the browser it was set from", async () => {
    const { deviceToken } = await setPin(holder(), PIN, "Android 14, Chrome 141");

    const owner = await resolveTrustedDevice(deviceToken);
    expect(owner).toMatchObject({ userId, name: "Test manager" });

    const devices = await listTrustedDevices(holder(), deviceToken);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
      label: "Android 14, Chrome 141",
      isThisDevice: true,
      id: expect.any(String),
      createdAt: expect.any(Date),
      lastUsedAt: expect.any(Date),
    });
  });

  it("never stores the token itself", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    const rows = await db.trustedDevice.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(deviceToken);
  });

  it("writes nothing on an account closed once the request reaches the lock", async () => {
    await db.user.update({ where: { id: userId }, data: { isActive: false } });
    await expect(setPin(holder(), PIN)).rejects.toMatchObject({
      messageKey: "auth.accountDisabled",
    });
    expect(await db.trustedDevice.count()).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).pinHash).toBeNull();
  });
});

describe("unlocking", () => {
  it("opens for the right code on a known device", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    const { pinHash, passwordHash } = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(await unlockWithPin(deviceToken, PIN)).toEqual({
      ok: true,
      userId,
      pinHash,
      needsMfa: false,
      passwordHash,
    });
  });

  it("opens no session after a password change that overtook the unlock", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    const unlocked = await unlockWithPin(deviceToken, PIN);
    if (!unlocked.ok) throw new Error("expected the code to open");

    await changePassword(holder(), PASSWORD, "new-horse-battery-staple");

    await expect(openSession(userId, { expectedPinHash: unlocked.pinHash })).rejects.toMatchObject({
      messageKey: "auth.pinIncorrect",
    });
    expect(await db.session.count({ where: { userId } })).toBe(0);
  });

  it("refuses the right code on an unknown device", async () => {
    await setPin(holder(), PIN);
    // The code alone is worth nothing: this is the whole reason four digits
    // are acceptable here.
    expect(await unlockWithPin("a-token-nobody-issued", PIN)).toMatchObject({
      ok: false,
      messageKey: "auth.pinIncorrect",
    });
  });

  it("answers a wrong code rather than throwing it, with the device kept", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    // A wrong code is what a guess produces, not a fault: the one refusal
    // shape every credential check returns.
    expect(await unlockWithPin(deviceToken, "1111")).toEqual({
      ok: false,
      messageKey: "auth.pinIncorrect",
    });
    expect(await resolveTrustedDevice(deviceToken)).not.toBeNull();
  });

  it("says the same thing either way", async () => {
    // An unknown device and a wrong code answer identically. Telling them apart
    // would tell whoever is holding the phone what they are holding.
    const { deviceToken } = await setPin(holder(), PIN);
    const wrongCode = await unlockWithPin(deviceToken, "9999");
    const wrongDevice = await unlockWithPin("nope", PIN);
    expect(wrongCode).toEqual(wrongDevice);
  });

  it("refuses a deactivated account", async () => {
    const secondManager = await manager("second-manager");
    const { deviceToken } = await setPin(holder(), PIN);
    await deactivateAccount(userId, {
      id: secondManager,
      role: "MANAGER",
      fleetId: LEGACY_FLEET_ID,
    });

    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
    expect(await unlockWithPin(deviceToken, PIN)).toMatchObject({ ok: false });
  });

  it("sends the device back to the password after too many wrong codes", async () => {
    const { deviceToken } = await setPin(holder(), PIN);

    for (let attempt = 1; attempt < SIGN_IN_MAX_ATTEMPTS; attempt += 1) {
      expect(await unlockWithPin(deviceToken, "9999")).toMatchObject({
        messageKey: "auth.pinIncorrect",
      });
    }

    // The last wrong code the window allows is the one that forgets the device:
    // kept until the refusal after it, a window left to lapse would hand out
    // the same number of guesses again, every quarter of an hour.
    expect(await unlockWithPin(deviceToken, "9999")).toEqual({
      ok: false,
      messageKey: "auth.pinLockedOut",
      forgotten: true,
    });

    // Gone for good: the right code no longer helps, only the password does.
    // And the answer does not change: the window stays spent, so a locked-out
    // browser is never told "incorrect" again, as if it could still guess.
    expect(await db.trustedDevice.count()).toBe(0);
    expect(await unlockWithPin(deviceToken, PIN)).toEqual({
      ok: false,
      messageKey: "auth.pinLockedOut",
      forgotten: true,
    });
  });

  it("counts a guess against the address it came from, and hands a good code's back", async () => {
    // The device half of the key is a cookie the caller wrote, so the address
    // is the only thing that puts a number on how many derivations one caller
    // may spend. A code that was right was never a guess, though: a morning of
    // ordinary unlocks must not eat the ceiling that signing in shares.
    const { deviceToken } = await setPin(holder(), PIN);
    const address = hashSignInClientAddress(ADDRESS);
    const spent = async (): Promise<number | undefined> =>
      (await db.signInAttempt.findUnique({ where: { identityHash: address } }))?.attempts;

    expect(await unlockWithPin(deviceToken, "9999", ADDRESS)).toMatchObject({ ok: false });
    expect(await spent()).toBe(1);

    expect(await unlockWithPin(deviceToken, PIN, ADDRESS)).toMatchObject({ ok: true, userId });
    expect(await spent()).toBe(1);
  });

  it("verifies no more codes than the limit when a burst of guesses arrives at once", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    const burst = 5 * SIGN_IN_MAX_ATTEMPTS;

    const outcomes = await Promise.all(
      Array.from({ length: burst }, (_, index) =>
        // Every wrong code distinct, so no single one is "the" guess.
        unlockWithPin(deviceToken, String(1000 + index * 7).padStart(4, "0")).then((outcome) =>
          outcome.ok ? "opened" : outcome.messageKey,
        ),
      ),
    );

    const compared = outcomes.filter((key) => key === "auth.pinIncorrect").length;
    expect(outcomes).not.toContain("opened");
    expect(compared).toBeLessThanOrEqual(SIGN_IN_MAX_ATTEMPTS);
    expect(outcomes.filter((key) => key === "auth.pinLockedOut").length).toBeGreaterThan(0);

    // The device went back to the password; the real code is now worth nothing.
    expect(await db.trustedDevice.count()).toBe(0);
    expect(await unlockWithPin(deviceToken, PIN)).toMatchObject({ ok: false });
  });

  it("answers busy without forgetting the device", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    exhaustCredentialAdmissionForTests();

    expect(await unlockWithPin(deviceToken, "9999")).toEqual({
      ok: false,
      messageKey: "auth.busy",
    });
    expect(await db.trustedDevice.count()).toBe(1);
    expect(await db.signInAttempt.count()).toBe(0);
  });

  it("counts failures per device, not per account", async () => {
    const first = await setPin(holder(), PIN);
    const second = await setPin(holder(), PIN);

    for (let attempt = 0; attempt < SIGN_IN_MAX_ATTEMPTS; attempt += 1) {
      await unlockWithPin(first.deviceToken, "9999");
    }

    // The other device is untouched: one phone being guessed at must not lock
    // the manager out of the one in his hand.
    expect(await unlockWithPin(second.deviceToken, PIN)).toMatchObject({ ok: true, userId });
  });
});

describe("a marker's ways of disappearing", () => {
  it("goes when the code is removed", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    await clearPin(holder());

    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
    expect(await db.trustedDevice.count()).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).pinHash).toBeNull();
  });

  it("goes when the password changes", async () => {
    // A password changed because it may have been seen must not leave a
    // four-digit way back in.
    const { deviceToken } = await setPin(holder(), PIN);
    await changePassword(holder(), PASSWORD, "a-brand-new-password");

    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).pinHash).toBeNull();
  });

  it("goes when every session is closed", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    await closeAllSessions(holder());
    expect(await resolveTrustedDevice(deviceToken)).toBeNull();
  });

  it("goes when the browser is forgotten, leaving the code alone", async () => {
    const first = await setPin(holder(), PIN);
    const second = await setPin(holder(), PIN);

    await forgetDevice(first.deviceToken, null);

    expect(await resolveTrustedDevice(first.deviceToken)).toBeNull();
    expect(await resolveTrustedDevice(second.deviceToken)).not.toBeNull();
  });

  it("goes when forgotten by its public id from the settings list", async () => {
    const first = await setPin(holder(), PIN);
    const second = await setPin(holder(), PIN);
    const listed = await listTrustedDevices(holder(), first.deviceToken);
    const other = listed.find((device) => !device.isThisDevice);
    expect(other).toBeDefined();

    await forgetTrustedDeviceById(holder(), other!.id);

    expect(await resolveTrustedDevice(second.deviceToken)).toBeNull();
    expect(await resolveTrustedDevice(first.deviceToken)).not.toBeNull();
  });
});

describe("the trusted-device MFA window", () => {
  it("asks for a second factor when the stamp is older than the window", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    const stale = new Date(Date.now() - (TRUSTED_DEVICE_MFA_DAYS + 1) * 24 * 60 * 60 * 1000);
    await db.trustedDevice.updateMany({
      where: { userId },
      data: { mfaSatisfiedAt: stale },
    });

    await expect(unlockWithPin(deviceToken, PIN)).resolves.toMatchObject({
      ok: true,
      userId,
      needsMfa: true,
      passwordHash: expect.any(String),
    });
  });

  it("unlocks with the PIN alone while the stamp is fresh, and a touch renews it", async () => {
    const { deviceToken } = await setPin(holder(), PIN);
    await expect(unlockWithPin(deviceToken, PIN)).resolves.toMatchObject({
      ok: true,
      needsMfa: false,
    });

    const stale = new Date(Date.now() - (TRUSTED_DEVICE_MFA_DAYS + 1) * 24 * 60 * 60 * 1000);
    await db.trustedDevice.updateMany({
      where: { userId },
      data: { mfaSatisfiedAt: stale },
    });
    await touchTrustedDeviceMfa(deviceToken);
    await expect(unlockWithPin(deviceToken, PIN)).resolves.toMatchObject({
      ok: true,
      needsMfa: false,
    });
  });
});
