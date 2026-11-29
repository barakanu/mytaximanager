import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIGN_IN_IP_MAX_ATTEMPTS,
  SIGN_IN_MAX_ATTEMPTS,
  accountThrottleIdentity,
  exhaustCredentialAdmissionForTests,
  hashSecret,
  hashSignInIdentity,
} from "@mtm/platform/security";
import { changePassword } from "../../src/identity/accounts/credentials";
import { setPin } from "../../src/identity/pin";
import { openSession } from "../../src/identity/sessions";
import { signInWithPassword } from "../../src/identity/sign-in";
import { createUser, db, resetDatabase } from "../support/helpers";
import { tally } from "../support/tally";

/**
 * Signing in with a password, end to end against the store.
 *
 * The property that matters most is the one a sequential test cannot see: a
 * burst of wrong passwords fired together gets no more verifications than the
 * window allows. Before attempts were reserved ahead of the verification, every
 * attempt in the burst read "under the limit" and every one was checked.
 */

const PASSWORD = "correct-horse-battery";
const USERNAME = "curie";

let userId: string;

beforeEach(async () => {
  await resetDatabase();
  const user = await createUser({
    role: "PARTNER",
    username: USERNAME,
    locale: "en",
    password: PASSWORD,
  });
  userId = user.id;
});

describe("signInWithPassword", () => {
  it("signs in with the right password and clears the window", async () => {
    await signInWithPassword(USERNAME, "wrong-password");
    const outcome = await signInWithPassword(USERNAME, PASSWORD, "198.51.100.4");

    expect(outcome).toMatchObject({
      ok: true,
      userId,
      locale: "en",
      mustChangePassword: false,
    });
    if (!outcome.ok) throw new Error("expected sign-in");
    expect(outcome.passwordHash).toEqual(
      (await db.user.findUniqueOrThrow({ where: { id: userId } })).passwordHash,
    );
    expect(
      await db.signInAttempt.findUnique({
        where: { identityHash: hashSignInIdentity(accountThrottleIdentity(userId)) },
      }),
    ).toBeNull();
  });

  it("refuses when the password was rotated after the verify started", async () => {
    const halfway = await signInWithPassword(USERNAME, PASSWORD);
    expect(halfway).toMatchObject({ ok: true });
    if (!halfway.ok) throw new Error("expected sign-in");

    await changePassword(
      { id: userId, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
      PASSWORD,
      "new-horse-battery-staple",
    );

    await expect(
      openSession(userId, { expectedPasswordHash: halfway.passwordHash }),
    ).rejects.toMatchObject({ messageKey: "auth.invalidCredentials" });
    expect(await db.session.count({ where: { userId } })).toBe(0);
  });

  it("opens the session against the digest an upgrade wrote, and no third one", async () => {
    // Stored at a cheaper factor, so signing in writes the upgrade of the same
    // password. The session may open against that upgrade — and against
    // nothing written after it: accepting "we rehashed" alone would open a
    // session for a stranger's digest after verifying the old password.
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "512");
    const outdated = await hashSecret(PASSWORD);
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    await db.user.update({ where: { id: userId }, data: { passwordHash: outdated } });

    const upgraded = await signInWithPassword(USERNAME, PASSWORD);
    if (!upgraded.ok) throw new Error("expected sign-in");
    expect(upgraded.passwordHash).not.toBe(outdated);
    expect(await db.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
      passwordHash: upgraded.passwordHash,
    });
    await expect(
      openSession(userId, { expectedPasswordHash: upgraded.passwordHash }),
    ).resolves.toMatchObject({ token: expect.any(String) });

    const rotated = await signInWithPassword(USERNAME, PASSWORD);
    if (!rotated.ok) throw new Error("expected sign-in");
    const stranger = await hashSecret("stranger-battery-staple");
    await db.user.update({ where: { id: userId }, data: { passwordHash: stranger } });
    await expect(
      openSession(userId, { expectedPasswordHash: rotated.passwordHash }),
    ).rejects.toMatchObject({ messageKey: "auth.invalidCredentials" });
    expect(await db.session.count({ where: { userId } })).toBe(1);
  });

  it("counts guesses at one account in one window, however the account is named", async () => {
    await db.user.update({ where: { id: userId }, data: { email: "curie@example.com" } });

    // Half the window by handle, half by address: eight guesses, not sixteen.
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      const identifier = index % 2 === 0 ? USERNAME : "curie@example.com";
      expect(await signInWithPassword(identifier, "wrong-password")).toMatchObject({
        messageKey: "auth.invalidCredentials",
      });
    }
    for (const identifier of [USERNAME, "curie@example.com"]) {
      expect(await signInWithPassword(identifier, PASSWORD)).toMatchObject({
        ok: false,
        messageKey: "auth.tooManyAttempts",
      });
    }
    // Nothing is kept under the identifiers themselves.
    expect(
      await db.signInAttempt.count({
        where: {
          identityHash: {
            in: [hashSignInIdentity(USERNAME), hashSignInIdentity("curie@example.com")],
          },
        },
      }),
    ).toBe(0);
  });

  it("does not let a stranger's wrong passwords lock the holder out", async () => {
    // Anyone who knows a handle could once send eight wrong passwords every
    // quarter of an hour and keep its holder out of the books indefinitely.
    const stranger = "198.51.100.23";
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      await signInWithPassword(USERNAME, "wrong-password", stranger);
    }
    expect(await signInWithPassword(USERNAME, PASSWORD, stranger)).toMatchObject({
      messageKey: "auth.tooManyAttempts",
    });

    expect(await signInWithPassword(USERNAME, PASSWORD, "203.0.113.9")).toMatchObject({
      ok: true,
      userId,
    });
  });

  it("gives an identifier that names nobody a window of its own", async () => {
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      await signInWithPassword("nobody", "wrong-password");
    }
    expect(await signInWithPassword("nobody", PASSWORD)).toMatchObject({
      messageKey: "auth.tooManyAttempts",
    });
    // The real account's window is untouched.
    expect(await signInWithPassword(USERNAME, PASSWORD)).toMatchObject({ ok: true });
  });

  it("says the same thing for an unknown account and a wrong password", async () => {
    const unknown = await signInWithPassword("nobody", PASSWORD);
    const wrong = await signInWithPassword(USERNAME, "wrong-password");
    expect(unknown).toEqual(wrong);
    expect(wrong).toEqual({ ok: false, messageKey: "auth.invalidCredentials" });
  });

  it("only says an account is disabled to someone who knows its password", async () => {
    await db.user.update({ where: { id: userId }, data: { isActive: false } });

    expect(await signInWithPassword(USERNAME, "wrong-password")).toMatchObject({
      messageKey: "auth.invalidCredentials",
    });
    expect(await signInWithPassword(USERNAME, PASSWORD)).toMatchObject({
      messageKey: "auth.accountDisabled",
    });
  });

  it("verifies no more wrong passwords than the limit when they all arrive at once", async () => {
    const burst = 6 * SIGN_IN_MAX_ATTEMPTS;
    const outcomes = await Promise.all(
      Array.from({ length: burst }, () => signInWithPassword(USERNAME, "wrong-password")),
    );
    const counts = tally(outcomes);

    // Every "invalid credentials" is one verification that ran. Anything past
    // the limit was turned away before the hash was touched.
    expect(counts["auth.invalidCredentials"]).toBe(SIGN_IN_MAX_ATTEMPTS);
    expect(counts["auth.tooManyAttempts"]).toBe(burst - SIGN_IN_MAX_ATTEMPTS);
    expect(counts.ok).toBeUndefined();

    // And the right password, afterwards, waits the window out like anyone.
    expect(await signInWithPassword(USERNAME, PASSWORD)).toMatchObject({
      ok: false,
      messageKey: "auth.tooManyAttempts",
    });
  });

  it("stops a guessable password at the change screen without calling it temporary", async () => {
    await db.user.update({
      where: { id: userId },
      data: { passwordHash: await hashSecret("azertyuiop") },
    });

    const outcome = await signInWithPassword(USERNAME, "azertyuiop");

    expect(outcome).toMatchObject({ ok: true, userId, mustChangePassword: true });
    const row = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.mustChangePassword).toBe(true);
    expect(row.temporaryPasswordExpiresAt).toBeNull();
  });

  it("clears the unlock code when a guessable password has to be replaced", async () => {
    await setPin({ id: userId, role: "PARTNER", fleetId: LEGACY_FLEET_ID }, "1357");
    await db.user.update({
      where: { id: userId },
      data: { passwordHash: await hashSecret("azertyuiop") },
    });

    expect(await signInWithPassword(USERNAME, "azertyuiop")).toMatchObject({
      ok: true,
      mustChangePassword: true,
    });
    const row = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.pinHash).toBeNull();
    expect(await db.trustedDevice.count()).toBe(0);
  });

  it("refuses a replacement built from the handle, and leaves the password", async () => {
    await expect(
      changePassword(
        { id: userId, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
        PASSWORD,
        "curie-stays-1",
      ),
    ).rejects.toMatchObject({ messageKey: "validation.passwordGuessable" });

    expect(await signInWithPassword(USERNAME, PASSWORD)).toMatchObject({
      ok: true,
      mustChangePassword: false,
    });
  });

  it("sheds a check before it is reserved when the process is already full", async () => {
    exhaustCredentialAdmissionForTests();

    expect(await signInWithPassword(USERNAME, "wrong-password")).toEqual({
      ok: false,
      messageKey: "auth.busy",
    });
    expect(await db.signInAttempt.count()).toBe(0);
  });

  it("caps one address spraying random identities, which each get a fresh window", async () => {
    const address = "203.0.113.99";
    const burst = 2 * SIGN_IN_IP_MAX_ATTEMPTS;
    const outcomes = await Promise.all(
      Array.from({ length: burst }, (_, index) =>
        signInWithPassword(`guess-${index}`, "wrong-password", address),
      ),
    );
    const counts = tally(outcomes);
    const verified = counts["auth.invalidCredentials"] ?? 0;

    // Forty verifications at once is more than the scrypt limiter queues, so
    // some of the burst may be answered "busy" — returned like any refusal, and
    // handed their attempt back, which a later one may take. However that
    // falls, verifications never pass the address ceiling.
    expect(verified).toBeGreaterThan(0);
    expect(verified).toBeLessThanOrEqual(SIGN_IN_IP_MAX_ATTEMPTS);
    expect(verified + (counts["auth.busy"] ?? 0) + (counts["auth.tooManyAttempts"] ?? 0)).toBe(
      burst,
    );
  });
});
