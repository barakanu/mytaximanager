import { enterActor, LEGACY_FLEET_ID, type Prisma } from "@mtm/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as SimpleWebAuthn from "@simplewebauthn/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import {
  beginWebAuthnAuthentication,
  finishWebAuthnAuthentication,
} from "../../src/identity/webauthn-assert";
import {
  beginWebAuthnRegistration,
  finishWebAuthnRegistration,
} from "../../src/identity/webauthn-register";
import {
  listWebAuthnCredentials,
  removeWebAuthnCredential,
} from "../../src/identity/webauthn-credentials";
import {
  accountNeedsMfaEnrollment,
  mfaStepAfterPassword,
  openMfaPending,
  purgeExpiredWebAuthnState,
  resolveMfaPending,
  storeChallenge,
  takeChallenge,
} from "../../src/identity/webauthn";
import { createUser, db, resetDatabase } from "../support/helpers";

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SimpleWebAuthn>();
  return {
    ...actual,
    generateRegistrationOptions: vi.fn(actual.generateRegistrationOptions),
    verifyRegistrationResponse: vi.fn(actual.verifyRegistrationResponse),
    generateAuthenticationOptions: vi.fn(actual.generateAuthenticationOptions),
    verifyAuthenticationResponse: vi.fn(actual.verifyAuthenticationResponse),
  };
});

const PASSWORD_HASH =
  "$argon2id$v=19$m=1024,t=3,p=1$dGVzdHNhbHQxMjM0NTY$dGVzdGhhc2gxMjM0NTY3ODkwMTIzNDU2Nzg5MDEyMzQ";

beforeEach(async () => {
  await resetDatabase();
  vi.mocked(generateRegistrationOptions).mockReset();
  vi.mocked(verifyRegistrationResponse).mockReset();
  vi.mocked(generateAuthenticationOptions).mockReset();
  vi.mocked(verifyAuthenticationResponse).mockReset();
});

describe("WebAuthn challenges and MFA pending", () => {
  it("stores a challenge and hands it back once", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const id = await storeChallenge(user.id, "registration", "challenge-value", now);
    await expect(takeChallenge(id, user.id, "registration", now)).resolves.toBe("challenge-value");
    await expect(takeChallenge(id, user.id, "registration", now)).rejects.toMatchObject({
      messageKey: "auth.mfa.challengeInvalid",
    });
  });

  it("refuses a challenge for the wrong purpose, owner or after expiry", async () => {
    const user = await createUser({ role: "PARTNER", password: "correct-horse-battery" });
    const other = await createUser({ role: "PARTNER", username: "other", password: "other-pass" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const id = await storeChallenge(user.id, "authentication", "chal", now);

    await expect(takeChallenge(id, user.id, "registration", now)).rejects.toMatchObject({
      messageKey: "auth.mfa.challengeInvalid",
    });
    await expect(takeChallenge(id, other.id, "authentication", now)).rejects.toMatchObject({
      messageKey: "auth.mfa.challengeInvalid",
    });
    await expect(
      takeChallenge(id, user.id, "authentication", new Date(now.getTime() + 6 * 60 * 1000)),
    ).rejects.toMatchObject({ messageKey: "auth.mfa.challengeExpired" });
  });

  it("opens and resolves an MFA-pending token, then expires it", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const opened = await openMfaPending(user.id, PASSWORD_HASH, now);
    const resolved = await resolveMfaPending(opened.token, now);
    expect(resolved.userId).toBe(user.id);
    expect(resolved.expectedPasswordHash).toBe(PASSWORD_HASH);

    await expect(
      resolveMfaPending(opened.token, new Date(now.getTime() + 6 * 60 * 1000)),
    ).rejects.toMatchObject({ messageKey: "auth.mfa.pendingExpired" });
  });

  it("purges expired challenges and pending rows", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    await storeChallenge(user.id, "registration", "old", new Date(now.getTime() - 10 * 60 * 1000));
    await openMfaPending(user.id, PASSWORD_HASH, new Date(now.getTime() - 10 * 60 * 1000));
    await storeChallenge(user.id, "authentication", "fresh", now);
    expect(await purgeExpiredWebAuthnState(now)).toBe(2);
    expect(await db.webAuthnChallenge.count()).toBe(1);
    expect(await db.mfaPending.count()).toBe(0);
  });

  it("treats a missing credential as enrolled when the suite skip is set", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    // Vitest injects MTM_SKIP_WEBAUTHN_ENROLLMENT=1 for this suite.
    expect(await accountNeedsMfaEnrollment(user.id)).toBe(false);
  });

  it("requires enrollment of a partner when there is no factor and the suite skip is off", async () => {
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    const user = await createUser({ role: "PARTNER", password: "correct-horse-battery" });
    expect(await accountNeedsMfaEnrollment(user.id)).toBe(true);
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: {
        userId: user.id,
        credentialId: "cred-1",
        publicKey: "cHVibGlj",
      },
    });
    expect(await accountNeedsMfaEnrollment(user.id)).toBe(false);
  });

  it("requires enrollment of a manager when the suite skip is off", async () => {
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    expect(await accountNeedsMfaEnrollment(user.id)).toBe(true);
  });
});

describe("the step after a password", () => {
  it("asserts a passkey the account holds, whether or not the suite skips enrollment", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "held", publicKey: "cHVibGlj" },
    });
    expect(await mfaStepAfterPassword(user.id)).toBe("assert");
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    expect(await mfaStepAfterPassword(user.id)).toBe("assert");
  });

  it("asks any account to enroll when there is no factor and the suite skip is off", async () => {
    const partner = await createUser({ role: "PARTNER", password: "correct-horse-battery" });
    const manager = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    expect(await mfaStepAfterPassword(partner.id)).toBe("none");
    expect(await mfaStepAfterPassword(manager.id)).toBe("none");
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    expect(await mfaStepAfterPassword(partner.id)).toBe("enroll");
    expect(await mfaStepAfterPassword(manager.id)).toBe("enroll");
  });
});

describe("WebAuthn registration", () => {
  it("begins registration and stores the challenge from the options", async () => {
    const user = await createUser({
      role: "MANAGER",
      username: "ada",
      password: "correct-horse-battery",
    });
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: {
        userId: user.id,
        credentialId: "already",
        publicKey: "cHVibGlj",
        transports: "internal,usb",
      },
    });
    vi.mocked(generateRegistrationOptions).mockResolvedValueOnce({
      challenge: "reg-challenge",
      rp: { name: "MyTaxiManager", id: "localhost" },
      user: { id: "x", name: "ada", displayName: "ada" },
      pubKeyCredParams: [],
      timeout: 60_000,
      excludeCredentials: [],
      authenticatorSelection: {},
      attestation: "none",
    } as Awaited<ReturnType<typeof generateRegistrationOptions>>);

    const begun = await beginWebAuthnRegistration({
      id: user.id,
      role: "MANAGER",
      fleetId: LEGACY_FLEET_ID,
    });
    expect(begun.challengeId).toBeTruthy();
    expect(begun.options.challenge).toBe("reg-challenge");
    expect(generateRegistrationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeCredentials: [
          expect.objectContaining({ id: "already", transports: ["internal", "usb"] }),
        ],
      }),
    );
  });

  it("refuses registration for an inactive account", async () => {
    const user = await createUser({
      role: "MANAGER",
      password: "correct-horse-battery",
      isActive: false,
    });
    await expect(
      beginWebAuthnRegistration({ id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID }),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND" });
  });

  it("finishes registration when verification succeeds", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const challengeId = await storeChallenge(user.id, "registration", "reg-chal", now);
    const publicKey = new Uint8Array(32).fill(7);
    vi.mocked(verifyRegistrationResponse).mockResolvedValueOnce({
      verified: true,
      registrationInfo: {
        credential: { id: "new-cred", publicKey, counter: 0 },
        credentialDeviceType: "singleDevice",
        credentialBackedUp: false,
        aaguid: "00000000-0000-0000-0000-000000000000",
        userVerified: true,
        origin: "http://localhost:3010",
        rpID: "localhost",
      },
    } as Awaited<ReturnType<typeof verifyRegistrationResponse>>);

    const created = await finishWebAuthnRegistration(
      { id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
      challengeId,
      {
        id: "new-cred",
        rawId: "new-cred",
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: "e30",
          attestationObject: "e30",
          transports: ["internal"],
        },
      },
      "Phone",
      now,
    );

    const row = await db.webAuthnCredential.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.credentialId).toBe("new-cred");
    expect(row.label).toBe("Phone");
    expect(row.transports).toBe("internal");
    expect(
      await db.auditEvent.count({
        where: { action: "WEBAUTHN_REGISTERED", entityId: user.id },
      }),
    ).toBe(1);
  });

  it("refuses a registration the authenticator library rejects", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const challengeId = await storeChallenge(user.id, "registration", "reg-chal", now);
    vi.mocked(verifyRegistrationResponse).mockRejectedValueOnce(new Error("bad attestation"));

    await expect(
      finishWebAuthnRegistration(
        { id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
        challengeId,
        {
          id: "x",
          rawId: "x",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", attestationObject: "e30" },
        },
        null,
        now,
      ),
    ).rejects.toMatchObject({ messageKey: "auth.mfa.registrationFailed" });
  });

  it("refuses a registration that is not verified", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const challengeId = await storeChallenge(user.id, "registration", "reg-chal", now);
    vi.mocked(verifyRegistrationResponse).mockResolvedValueOnce({
      verified: false,
    } as Awaited<ReturnType<typeof verifyRegistrationResponse>>);

    await expect(
      finishWebAuthnRegistration(
        { id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
        challengeId,
        {
          id: "x",
          rawId: "x",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", attestationObject: "e30" },
        },
        null,
        now,
      ),
    ).rejects.toMatchObject({ messageKey: "auth.mfa.registrationFailed" });
  });

  it("refuses a credential that is already registered", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "dup", publicKey: "cHVibGlj" },
    });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const challengeId = await storeChallenge(user.id, "registration", "reg-chal", now);
    const publicKey = new Uint8Array(32).fill(1);
    vi.mocked(verifyRegistrationResponse).mockResolvedValueOnce({
      verified: true,
      registrationInfo: {
        credential: { id: "dup", publicKey, counter: 0 },
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true,
        aaguid: "00000000-0000-0000-0000-000000000000",
        userVerified: true,
        origin: "http://localhost:3010",
        rpID: "localhost",
      },
    } as Awaited<ReturnType<typeof verifyRegistrationResponse>>);

    await expect(
      finishWebAuthnRegistration(
        { id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
        challengeId,
        {
          id: "dup",
          rawId: "dup",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", attestationObject: "e30" },
        },
        null,
        now,
      ),
    ).rejects.toMatchObject({ messageKey: "auth.mfa.credentialExists" });
  });
});

describe("WebAuthn authentication", () => {
  async function pendingWithCredential() {
    const user = await createUser({
      role: "PARTNER",
      username: "passkey-user",
      password: "correct-horse-battery",
    });
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: {
        userId: user.id,
        credentialId: "auth-cred",
        publicKey: Buffer.from(new Uint8Array(32).fill(9)).toString("base64url"),
        counter: 1n,
        transports: "hybrid",
      },
    });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const pending = await openMfaPending(user.id, stored.passwordHash, now);
    return { user, now, pending, passwordHash: stored.passwordHash };
  }

  it("begins authentication from a pending token", async () => {
    const { pending, now } = await pendingWithCredential();
    vi.mocked(generateAuthenticationOptions).mockResolvedValueOnce({
      challenge: "auth-challenge",
      timeout: 60_000,
      rpId: "localhost",
      allowCredentials: [],
      userVerification: "preferred",
    } as Awaited<ReturnType<typeof generateAuthenticationOptions>>);

    const begun = await beginWebAuthnAuthentication(pending.token, now);
    expect(begun.options.challenge).toBe("auth-challenge");
    expect(generateAuthenticationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        allowCredentials: [expect.objectContaining({ id: "auth-cred", transports: ["hybrid"] })],
      }),
    );
  });

  it("refuses authentication when the account has no passkey", async () => {
    const user = await createUser({ role: "MANAGER", password: "correct-horse-battery" });
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    const now = new Date("2026-10-10T12:00:00.000Z");
    const pending = await openMfaPending(user.id, stored.passwordHash, now);
    await expect(beginWebAuthnAuthentication(pending.token, now)).rejects.toMatchObject({
      messageKey: "auth.mfa.required",
    });
  });

  it("finishes authentication when verification succeeds", async () => {
    const { user, now, pending, passwordHash } = await pendingWithCredential();
    const challengeId = await storeChallenge(user.id, "authentication", "auth-chal", now);
    vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
      verified: true,
      authenticationInfo: {
        newCounter: 2,
        credentialID: "auth-cred",
        userVerified: true,
        credentialDeviceType: "singleDevice",
        credentialBackedUp: false,
        origin: "http://localhost:3010",
        rpID: "localhost",
      },
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);

    const outcome = await finishWebAuthnAuthentication(
      pending.token,
      challengeId,
      {
        id: "auth-cred",
        rawId: "auth-cred",
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: "e30",
          authenticatorData: "e30",
          signature: "e30",
        },
      },
      "198.51.100.10",
      now,
    );

    expect(outcome).toMatchObject({ ok: true, userId: user.id, passwordHash, locale: "fr" });
    expect(await db.mfaPending.count()).toBe(0);
    expect(
      (await db.webAuthnCredential.findUniqueOrThrow({ where: { credentialId: "auth-cred" } }))
        .counter,
    ).toBe(2n);
  });

  it("refuses a finished assertion with a bad challenge or unknown credential", async () => {
    const { user, now, pending } = await pendingWithCredential();
    const challengeId = await storeChallenge(user.id, "authentication", "auth-chal", now);

    const badChallenge = await finishWebAuthnAuthentication(
      pending.token,
      "missing-challenge",
      {
        id: "auth-cred",
        rawId: "auth-cred",
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
      },
      null,
      now,
    );
    expect(badChallenge).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });

    const fresh = await openMfaPending(
      user.id,
      (await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash,
      now,
    );
    const challengeId2 = await storeChallenge(user.id, "authentication", "auth-chal-2", now);
    const unknown = await finishWebAuthnAuthentication(
      fresh.token,
      challengeId2,
      {
        id: "no-such-cred",
        rawId: "no-such-cred",
        type: "public-key",
        clientExtensionResults: {},
        response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
      },
      null,
      now,
    );
    expect(unknown).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });
    expect(await db.auditEvent.count({ where: { action: "MFA_FAILED" } })).toBe(1);
    // First call consumed challengeId; silence unused.
    expect(challengeId).toBeTruthy();
  });

  it("refuses when the library rejects or does not verify the assertion", async () => {
    const { user, now, pending } = await pendingWithCredential();
    const challengeId = await storeChallenge(user.id, "authentication", "auth-chal", now);
    vi.mocked(verifyAuthenticationResponse).mockRejectedValueOnce(new Error("bad sig"));

    expect(
      await finishWebAuthnAuthentication(
        pending.token,
        challengeId,
        {
          id: "auth-cred",
          rawId: "auth-cred",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
        },
        null,
        now,
      ),
    ).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });

    const pending2 = await openMfaPending(
      user.id,
      (await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash,
      now,
    );
    const challengeId2 = await storeChallenge(user.id, "authentication", "auth-chal-2", now);
    vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
      verified: false,
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);

    expect(
      await finishWebAuthnAuthentication(
        pending2.token,
        challengeId2,
        {
          id: "auth-cred",
          rawId: "auth-cred",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
        },
        null,
        now,
      ),
    ).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });
  });

  it("refuses when the password was rotated after the pending token was opened", async () => {
    const { user, now, pending } = await pendingWithCredential();
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: `${PASSWORD_HASH}rotated` },
    });
    const challengeId = await storeChallenge(user.id, "authentication", "auth-chal", now);
    vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
      verified: true,
      authenticationInfo: {
        newCounter: 3,
        credentialID: "auth-cred",
        userVerified: true,
        credentialDeviceType: "singleDevice",
        credentialBackedUp: false,
        origin: "http://localhost:3010",
        rpID: "localhost",
      },
    } as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);

    expect(
      await finishWebAuthnAuthentication(
        pending.token,
        challengeId,
        {
          id: "auth-cred",
          rawId: "auth-cred",
          type: "public-key",
          clientExtensionResults: {},
          response: { clientDataJSON: "e30", authenticatorData: "e30", signature: "e30" },
        },
        null,
        now,
      ),
    ).toMatchObject({ ok: false, messageKey: "auth.invalidCredentials" });
  });
});

describe("WebAuthn credential lifecycle", () => {
  const PASSWORD = "correct-horse-battery";

  it("lists the holder's passkeys and nobody else's", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const other = await createUser({
      role: "PARTNER",
      username: "other-keys",
      password: PASSWORD,
    });
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "mine", publicKey: "cHVibGlj", label: "Phone" },
    });
    enterActor(other.id);
    await db.webAuthnCredential.create({
      data: { userId: other.id, credentialId: "theirs", publicKey: "cHVibGlj" },
    });

    const listed = await listWebAuthnCredentials({
      id: user.id,
      role: "MANAGER",
      fleetId: LEGACY_FLEET_ID,
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ label: "Phone" });
  });

  it("removes a passkey after the password is confirmed when another factor remains", async () => {
    const user = await createUser({ role: "PARTNER", password: PASSWORD });
    enterActor(user.id);
    const credential = await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "to-drop", publicKey: "cHVibGlj", label: "Old" },
    });
    await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "kept", publicKey: "cHVibGlj", label: "Phone" },
    });

    await removeWebAuthnCredential(
      { id: user.id, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
      credential.id,
    );

    expect(await db.webAuthnCredential.count({ where: { userId: user.id } })).toBe(1);
    expect(
      await db.auditEvent.count({
        where: { action: "WEBAUTHN_REMOVED", entityId: user.id },
      }),
    ).toBe(1);
  });

  it("refuses to remove another's passkey", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const other = await createUser({
      role: "PARTNER",
      username: "other-remove",
      password: PASSWORD,
    });
    enterActor(user.id);
    const credential = await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "keep", publicKey: "cHVibGlj" },
    });
    enterActor(other.id);
    const foreign = await db.webAuthnCredential.create({
      data: { userId: other.id, credentialId: "foreign", publicKey: "cHVibGlj" },
    });

    await expect(
      removeWebAuthnCredential(
        { id: user.id, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
        foreign.id,
      ),
    ).rejects.toMatchObject({
      messageKey: "errors.NOT_FOUND",
      params: { what: "settings.passkey" },
    });
    // `enterActor` sticks for this chain, and a nested `run` does not replace
    // it, so the count sets the GUC for its own transaction.
    const countAs = (userId: string, id: string) =>
      db.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
        return tx.webAuthnCredential.count({ where: { id } });
      });
    expect(await countAs(user.id, credential.id)).toBe(1);
    expect(await countAs(other.id, foreign.id)).toBe(1);
  });

  it("refuses to drop a partner's last passkey", async () => {
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    const user = await createUser({ role: "PARTNER", password: PASSWORD });
    enterActor(user.id);
    const credential = await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "last", publicKey: "cHVibGlj" },
    });
    expect(await accountNeedsMfaEnrollment(user.id)).toBe(false);

    await expect(
      removeWebAuthnCredential(
        { id: user.id, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
        credential.id,
      ),
    ).rejects.toMatchObject({ messageKey: "auth.passkeyLastRequired" });
    expect(await db.webAuthnCredential.count({ where: { userId: user.id } })).toBe(1);
  });
});
