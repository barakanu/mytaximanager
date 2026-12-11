import { beforeEach, describe, expect, it, vi } from "vitest";
import { enterActor, prisma } from "@mtm/database";
import { totpCodeAt } from "@mtm/platform/security";
import {
  beginTotpEnrollment,
  finishTotpAuthentication,
  finishTotpEnrollment,
  getTotpCredential,
  mfaRequired,
  mfaStepAfterPassword,
  openMfaPending,
  removeTotpCredential,
} from "../../src/index";
import { createUser, resetDatabase } from "../support/helpers";

const PASSWORD = "correct-horse-battery";

beforeEach(resetDatabase);

describe("TOTP enrollment and assertion", () => {
  it("enrolls with a live code, asserts after password, and refuses a replay", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "MANAGER" as const };

    const begun = await beginTotpEnrollment(actor);
    expect(begun.secretBase32.length).toBeGreaterThan(10);
    expect(begun.otpauthUri.startsWith("otpauth://")).toBe(true);

    const pending = await prisma.totpCredential.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(pending.verifiedAt).toBeNull();
    const secret = Buffer.from(pending.secret);
    const now = new Date();
    const code = totpCodeAt(secret, BigInt(Math.floor(now.getTime() / 1000 / 30)));

    await finishTotpEnrollment(actor, code, now);
    expect(await getTotpCredential(actor)).not.toBeNull();
    expect(await mfaStepAfterPassword(user.id)).toBe("assert");

    const opened = await openMfaPending(user.id, user.passwordHash);
    const assertNow = new Date(now.getTime() + 45_000);
    const nextCode = totpCodeAt(secret, BigInt(Math.floor(assertNow.getTime() / 1000 / 30)));
    const outcome = await finishTotpAuthentication(opened.token, nextCode, null, assertNow);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.userId).toBe(user.id);

    const replay = await openMfaPending(user.id, user.passwordHash);
    const again = await finishTotpAuthentication(replay.token, nextCode, null, assertNow);
    expect(again.ok).toBe(false);
  });

  it("refuses to remove the last authenticator while no passkey remains", async () => {
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    const user = await createUser({ role: "PARTNER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "PARTNER" as const };

    await beginTotpEnrollment(actor);
    const row = await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    const secret = Buffer.from(row.secret);
    const now = new Date();
    await finishTotpEnrollment(
      actor,
      totpCodeAt(secret, BigInt(Math.floor(now.getTime() / 1000 / 30))),
      now,
    );

    expect(await mfaRequired()).toBe(true);
    await expect(removeTotpCredential(actor)).rejects.toMatchObject({
      messageKey: "auth.totpLastRequired",
    });
  });

  it("refuses a second enrollment, a bad confirm code, and assert without a factor", async () => {
    const user = await createUser({ role: "MANAGER", password: PASSWORD });
    const actor = { id: user.id, fleetId: user.fleetId, role: "MANAGER" as const };
    const now = new Date();

    await beginTotpEnrollment(actor, now);
    const pending = await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    const secret = Buffer.from(pending.secret);
    await finishTotpEnrollment(
      actor,
      totpCodeAt(secret, BigInt(Math.floor(now.getTime() / 1000 / 30))),
      now,
    );

    await expect(beginTotpEnrollment(actor, now)).rejects.toMatchObject({
      messageKey: "auth.totp.exists",
    });
    await expect(finishTotpEnrollment(actor, "000000", now)).rejects.toMatchObject({
      messageKey: "auth.totp.exists",
    });

    const other = await createUser({ role: "PARTNER", password: PASSWORD });
    const otherActor = { id: other.id, fleetId: other.fleetId, role: "PARTNER" as const };
    await expect(finishTotpEnrollment(otherActor, "123456", now)).rejects.toMatchObject({
      messageKey: "auth.totp.notStarted",
    });
    await beginTotpEnrollment(otherActor, now);
    await expect(finishTotpEnrollment(otherActor, "000000", now)).rejects.toMatchObject({
      messageKey: "auth.totp.invalidCode",
    });

    enterActor(user.id);
    await prisma.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "keeps-mfa", publicKey: "cHVibGlj" },
    });
    await removeTotpCredential(actor);
    const opened = await openMfaPending(user.id, user.passwordHash);
    await expect(finishTotpAuthentication(opened.token, "123456", null, now)).rejects.toMatchObject(
      { messageKey: "auth.mfa.required" },
    );
  });
});
