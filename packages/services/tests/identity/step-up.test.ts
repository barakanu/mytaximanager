import { beforeEach, describe, expect, it, vi } from "vitest";
import { enterActor } from "@mtm/database";
import { totpCodeAt } from "@mtm/platform/security";
import {
  beginTotpEnrollment,
  finishTotpEnrollment,
  isRecentlyReauthenticated,
  openSession,
  resolveSession,
} from "../../src";
import {
  beginWebAuthnStepUp,
  finishTotpStepUp,
  finishWebAuthnStepUp,
} from "../../src/identity/step-up";
import * as passkeyAssert from "../../src/identity/webauthn-assert-core";
import { createUser, db, resetDatabase } from "../support/helpers";

const PASSWORD = "correct-horse-battery";

beforeEach(async () => {
  await resetDatabase();
});

describe("TOTP step-up on an open session", () => {
  it("stamps the re-authentication window without opening another session", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "MANAGER" as const };
    const now = new Date();

    await beginTotpEnrollment(actor, now);
    const pending = await db.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    const secret = Buffer.from(pending.secret);
    await finishTotpEnrollment(
      actor,
      totpCodeAt(secret, BigInt(Math.floor(now.getTime() / 1000 / 30))),
      now,
    );

    const { token } = await openSession(user.id, {
      expectedPasswordHash: user.passwordHash,
    });
    const before = await resolveSession(token);
    expect(before).not.toBeNull();
    expect(isRecentlyReauthenticated(before!.reauthenticatedAt)).toBe(false);

    const assertAt = new Date(now.getTime() + 45_000);
    const code = totpCodeAt(secret, BigInt(Math.floor(assertAt.getTime() / 1000 / 30)));
    const outcome = await finishTotpStepUp(actor, before!.sessionId, code, assertAt);
    expect(outcome.ok).toBe(true);

    const after = await resolveSession(token);
    expect(isRecentlyReauthenticated(after?.reauthenticatedAt, assertAt.getTime())).toBe(true);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it("refuses a wrong authenticator code", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "MANAGER" as const };
    const now = new Date();
    await beginTotpEnrollment(actor, now);
    const pending = await db.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    await finishTotpEnrollment(
      actor,
      totpCodeAt(Buffer.from(pending.secret), BigInt(Math.floor(now.getTime() / 1000 / 30))),
      now,
    );
    const { token } = await openSession(user.id, {
      expectedPasswordHash: user.passwordHash,
    });
    const session = await resolveSession(token);
    const outcome = await finishTotpStepUp(actor, session!.sessionId, "000000", now);
    expect(outcome).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });
  });
});

describe("passkey step-up on an open session", () => {
  it("begins and finishes a passkey assertion into the re-auth window", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "MANAGER" as const };
    enterActor(user.id);
    const credential = await db.webAuthnCredential.create({
      data: {
        userId: user.id,
        credentialId: "step-up-cred",
        publicKey: Buffer.from(new Uint8Array(32).fill(3)).toString("base64url"),
        counter: 1n,
        transports: "internal",
      },
    });
    const now = new Date("2026-10-17T08:00:00.000Z");
    const { token } = await openSession(user.id, {
      expectedPasswordHash: user.passwordHash,
    });
    const session = await resolveSession(token);
    expect(session).not.toBeNull();

    // Spy the shared module exports (live bindings), not SimpleWebAuthn: the
    // suite's restoreAllMocks / mockReset on @simplewebauthn/server must not
    // decide whether this step-up finishes.
    vi.spyOn(passkeyAssert, "beginPasskeyAssertion").mockResolvedValue({
      challengeId: "step-up-challenge-id",
      options: {
        challenge: "step-up-challenge",
        timeout: 60_000,
        rpId: "localhost",
        allowCredentials: [],
        userVerification: "preferred",
      },
    });
    vi.spyOn(passkeyAssert, "verifyPasskeyAssertion").mockResolvedValue({
      ok: true,
      credentialId: credential.id,
      newCounter: 4,
    });

    const begun = await beginWebAuthnStepUp(actor, now);
    expect(begun.challengeId).toBe("step-up-challenge-id");

    const outcome = await finishWebAuthnStepUp(
      actor,
      session!.sessionId,
      begun.challengeId,
      {
        id: "step-up-cred",
        rawId: "step-up-cred",
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: "e30",
          authenticatorData: "e30",
          signature: "e30",
        },
      },
      now,
    );
    expect(outcome.ok).toBe(true);
    expect(passkeyAssert.verifyPasskeyAssertion).toHaveBeenCalledWith(
      actor.id,
      "step-up-challenge-id",
      expect.objectContaining({ id: "step-up-cred" }),
      now,
    );
    expect(
      isRecentlyReauthenticated((await resolveSession(token))?.reauthenticatedAt, now.getTime()),
    ).toBe(true);
    expect(
      (await db.webAuthnCredential.findUniqueOrThrow({ where: { id: credential.id } })).counter,
    ).toBe(4n);
  });
});
