import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGN_IN_MAX_ATTEMPTS,
  exhaustCredentialAdmissionForTests,
  hashSignInIdentity,
  reauthThrottleIdentity,
} from "@mtm/platform/security";
import { changePassword } from "../../src/identity/accounts/credentials";
import { openSession, resolveSession } from "../../src/identity/sessions";
import {
  REAUTH_WINDOW_MS,
  confirmPassword,
  isRecentlyReauthenticated,
  verifyCurrentPassword,
} from "../../src/identity/reauth";
import { signInWithPassword } from "../../src/identity/sign-in";
import type { Actor } from "../../src/shared/actor";
import { createUser, db, resetDatabase } from "../support/helpers";
import { tally } from "../support/tally";

/**
 * Typing one's own password again while signed in.
 *
 * Every such check — changing the password, setting an unlock code, confirming
 * an act that cannot be undone — is reserved, verified and settled like a
 * sign-in. Before, each called `verifySecret` directly, so a session left open
 * could guess at its owner's password as fast as the server would verify.
 */

const PASSWORD = "correct-horse-battery";

let userId: string;
const holder = (): Actor => ({ id: userId, role: "MANAGER", fleetId: LEGACY_FLEET_ID });

beforeEach(async () => {
  await resetDatabase();
  const user = await createUser({ role: "MANAGER", username: "lovelace", password: PASSWORD });
  userId = user.id;
});

describe("verifyCurrentPassword", () => {
  it("answers busy before it reserves, so nothing is counted", async () => {
    exhaustCredentialAdmissionForTests();

    expect(await verifyCurrentPassword(userId, PASSWORD)).toEqual({
      ok: false,
      messageKey: "auth.busy",
    });
    expect(await db.signInAttempt.count()).toBe(0);
  });

  it("answers a wrong password with its own sentence, not the sign-in one", async () => {
    expect(await verifyCurrentPassword(userId, "wrong")).toEqual({
      ok: false,
      messageKey: "auth.currentPasswordIncorrect",
    });
  });

  it("verifies no more guesses than the limit when a burst arrives at once", async () => {
    const burst = 4 * SIGN_IN_MAX_ATTEMPTS;
    const outcomes = await Promise.all(
      Array.from({ length: burst }, () => verifyCurrentPassword(userId, "wrong-guess")),
    );
    const counts = tally(outcomes);

    expect(counts["auth.currentPasswordIncorrect"]).toBe(SIGN_IN_MAX_ATTEMPTS);
    expect(counts["auth.tooManyAttempts"]).toBe(burst - SIGN_IN_MAX_ATTEMPTS);

    // And the right password waits the window out like anyone.
    expect(await verifyCurrentPassword(userId, PASSWORD)).toEqual({
      ok: false,
      messageKey: "auth.tooManyAttempts",
      params: { minutes: expect.any(Number) },
    });
  });

  it("clears the window once the right password is typed", async () => {
    await verifyCurrentPassword(userId, "wrong");
    expect(await verifyCurrentPassword(userId, PASSWORD)).toMatchObject({ ok: true });

    expect(
      await db.signInAttempt.findUnique({
        where: { identityHash: hashSignInIdentity(reauthThrottleIdentity(userId)) },
      }),
    ).toBeNull();
  });

  it("keeps its own window: signing in neither spends nor resets it", async () => {
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      await verifyCurrentPassword(userId, "wrong");
    }

    // The owner can still sign in; the guesses made from the session stand.
    expect(await signInWithPassword("lovelace", PASSWORD)).toMatchObject({ ok: true });
    expect(await verifyCurrentPassword(userId, PASSWORD)).toMatchObject({
      messageKey: "auth.tooManyAttempts",
    });
  });
});

describe("the writers that ask for the current password", () => {
  it("raise the refusal as the error a form reads, keeping its status", async () => {
    await expect(changePassword(holder(), "wrong", "a-new-password-1")).rejects.toMatchObject({
      code: "INVALID_INPUT",
      status: 422,
      messageKey: "auth.currentPasswordIncorrect",
    });
    for (let index = 1; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      await changePassword(holder(), "wrong", "a-new-password-1").catch(() => undefined);
    }
    await expect(changePassword(holder(), PASSWORD, "a-new-password-1")).rejects.toMatchObject({
      status: 429,
      messageKey: "auth.tooManyAttempts",
      params: { minutes: expect.any(Number) },
    });
  });

  it("throttles changing the password", async () => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 2 * SIGN_IN_MAX_ATTEMPTS }, () =>
        changePassword(holder(), "wrong-guess", "a-new-password-1"),
      ),
    );
    const counts = tally(outcomes);
    expect(counts["auth.currentPasswordIncorrect"]).toBe(SIGN_IN_MAX_ATTEMPTS);
    expect(counts["auth.tooManyAttempts"]).toBe(SIGN_IN_MAX_ATTEMPTS);
    await expect(changePassword(holder(), PASSWORD, "a-new-password-1")).rejects.toMatchObject({
      messageKey: "auth.tooManyAttempts",
    });
  });

  it("throttles confirming the password, in the same window", async () => {
    for (let index = 0; index < SIGN_IN_MAX_ATTEMPTS; index += 1) {
      await expect(
        changePassword(holder(), "wrong-guess", "a-new-password-1"),
      ).rejects.toMatchObject({ messageKey: "auth.currentPasswordIncorrect" });
    }
    const { token } = await openSession(userId);
    const session = await resolveSession(token);
    expect(await confirmPassword(holder(), session!.sessionId, PASSWORD)).toMatchObject({
      messageKey: "auth.tooManyAttempts",
    });
  });
});

describe("confirmPassword", () => {
  it("stamps the session it was typed on, and only that one", async () => {
    const here = await openSession(userId, { userAgent: "phone" });
    const there = await openSession(userId, { userAgent: "laptop" });
    const hereSession = await resolveSession(here.token);

    const confirmed = await confirmPassword(holder(), hereSession!.sessionId, PASSWORD);
    if (!confirmed.ok) throw new Error("expected the password to be confirmed");

    const confirmedHere = await resolveSession(here.token);
    const confirmedThere = await resolveSession(there.token);
    expect(isRecentlyReauthenticated(confirmedHere?.reauthenticatedAt)).toBe(true);
    expect(confirmedThere?.reauthenticatedAt).toBeNull();
    expect(confirmed.until.getTime() - confirmedHere!.reauthenticatedAt!.getTime()).toBe(
      REAUTH_WINDOW_MS,
    );
  });

  it("stamps nothing for a wrong password", async () => {
    const { token } = await openSession(userId);
    const session = await resolveSession(token);

    expect(await confirmPassword(holder(), session!.sessionId, "wrong")).toEqual({
      ok: false,
      messageKey: "auth.currentPasswordIncorrect",
    });
    expect((await resolveSession(token))?.reauthenticatedAt).toBeNull();
  });

  it("refuses to vouch for a session that is not this account's", async () => {
    const other = await createUser({
      role: "PARTNER",
      username: "curie",
      password: "another-password",
    });
    const { token } = await openSession(other.id);
    const otherSession = await resolveSession(token);

    await expect(
      confirmPassword(holder(), otherSession!.sessionId, PASSWORD),
    ).rejects.toMatchObject({
      code: "NON_AUTHENTICATED",
    });
    expect((await resolveSession(token))?.reauthenticatedAt).toBeNull();
  });
});

describe("isRecentlyReauthenticated", () => {
  it("covers the few minutes after a confirmation, and nothing before or after", () => {
    const at = new Date("2026-09-16T10:00:00Z");
    expect(isRecentlyReauthenticated(null, at.getTime())).toBe(false);
    expect(isRecentlyReauthenticated(at, at.getTime())).toBe(true);
    expect(isRecentlyReauthenticated(at, at.getTime() + REAUTH_WINDOW_MS - 1)).toBe(true);
    expect(isRecentlyReauthenticated(at, at.getTime() + REAUTH_WINDOW_MS)).toBe(false);
    // A stamp from the future is a clock that moved, not a confirmation.
    expect(isRecentlyReauthenticated(at, at.getTime() - 1_000)).toBe(false);
  });
});
