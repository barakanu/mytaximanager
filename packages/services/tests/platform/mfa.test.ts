import { beforeEach, describe, expect, it, vi } from "vitest";
import { enterActor, LEGACY_FLEET_ID } from "@mtm/database";
import {
  accountNeedsMfaEnrollment,
  accountRequiresSecondFactor,
  listManagedAccounts,
  managedAccount,
  mfaCoverage,
  mfaStepAfterPassword,
  mfaRequired,
  platformAccountsWithoutMfa,
  platformFleet,
  removeWebAuthnCredential,
} from "../../src";
import {
  createManager,
  createPlatformOperator,
  createUser,
  db,
  resetDatabase,
} from "../support/helpers";

/**
 * Every account owes a second factor. Enrollment stops anyone without one;
 * the last factor cannot be removed.
 */

const PASSWORD = "correct-horse-battery";

beforeEach(resetDatabase);

describe("the platform's second-factor rule", () => {
  it("is always on", async () => {
    expect(await mfaRequired()).toBe(true);
    expect(await accountRequiresSecondFactor((await createUser({ role: "PARTNER" })).id)).toBe(
      true,
    );
  });

  it("sends any account with no factor to enrollment", async () => {
    vi.stubEnv("MTM_SKIP_WEBAUTHN_ENROLLMENT", "");
    const partner = await createUser({ role: "PARTNER", password: PASSWORD });
    expect(await accountNeedsMfaEnrollment(partner.id)).toBe(true);
    expect(await mfaStepAfterPassword(partner.id)).toBe("enroll");

    const manager = await createUser({ role: "MANAGER", password: PASSWORD });
    expect(await mfaStepAfterPassword(manager.id)).toBe("enroll");

    const operator = await createPlatformOperator();
    expect(await mfaStepAfterPassword(operator.id)).toBe("enroll");

    enterActor(partner.id);
    await db.webAuthnCredential.create({
      data: { userId: partner.id, credentialId: "held", publicKey: "cHVibGlj" },
    });
    expect(await mfaStepAfterPassword(partner.id)).toBe("assert");
    expect(await accountNeedsMfaEnrollment(partner.id)).toBe(false);
  });

  it("refuses to remove anyone's last passkey", async () => {
    const user = await createUser({ role: "PARTNER", password: PASSWORD });
    enterActor(user.id);
    const first = await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "first", publicKey: "cHVibGlj" },
    });
    const second = await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "second", publicKey: "cHVibGlj" },
    });

    await removeWebAuthnCredential(
      { id: user.id, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
      first.id,
    );
    await expect(
      removeWebAuthnCredential(
        { id: user.id, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
        second.id,
      ),
    ).rejects.toMatchObject({ messageKey: "auth.passkeyLastRequired" });
    expect(await db.webAuthnCredential.count({ where: { userId: user.id } })).toBe(1);
  });

  it("counts the accounts a requirement would stop, and a fleet's members who hold a factor", async () => {
    const operator = await createPlatformOperator();
    const manager = await createManager("covered@example.test");
    enterActor(manager.id);
    await db.webAuthnCredential.create({
      data: { userId: manager.id, credentialId: "held", publicKey: "cHVibGlj" },
    });
    const totpOnly = await createUser({
      role: "PARTNER",
      username: "totp-only",
      password: PASSWORD,
    });
    enterActor(totpOnly.id);
    await db.totpCredential.create({
      data: {
        userId: totpOnly.id,
        secret: Uint8Array.from([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
        ]),
        verifiedAt: new Date(),
      },
    });
    const uncovered = await createUser({
      role: "PARTNER",
      username: "uncovered",
      password: PASSWORD,
    });

    const coverage = await mfaCoverage(operator.id);
    expect(coverage.accounts).toBeGreaterThanOrEqual(3);
    expect(coverage.without).toBeGreaterThanOrEqual(1);
    expect(coverage.without).toBeLessThan(coverage.accounts);

    const detail = await platformFleet(operator.id, uncovered.fleetId);
    const held = detail.members.find((member) => member.email === manager.email);
    const app = detail.members.find((member) => member.username === "totp-only");
    const open = detail.members.find((member) => member.username === "uncovered");
    expect(held).toMatchObject({ hasPasskey: true, hasTotp: false });
    expect(app).toMatchObject({ hasPasskey: false, hasTotp: true });
    expect(open).toMatchObject({ hasPasskey: false, hasTotp: false });
    await expect(mfaCoverage(uncovered.id)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    const without = await platformAccountsWithoutMfa(operator.id);
    expect(without.map((account) => account.username)).toContain("uncovered");
    expect(without.map((account) => account.username)).not.toContain("totp-only");
    expect(without.find((account) => account.email === manager.email)).toBeUndefined();
    await expect(platformAccountsWithoutMfa(uncovered.id)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("tells a manager which of their accounts hold a second factor, and nothing of the secret", async () => {
    const manager = await createManager("held@example.test");
    enterActor(manager.id);
    await db.webAuthnCredential.create({
      data: { userId: manager.id, credentialId: "secret-credential", publicKey: "cHVibGlj" },
    });
    const partner = await createUser({ role: "PARTNER", username: "bare" });
    const withApp = await createUser({ role: "PARTNER", username: "with-app" });
    enterActor(withApp.id);
    await db.totpCredential.create({
      data: {
        userId: withApp.id,
        secret: Uint8Array.from([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
        ]),
        verifiedAt: new Date(),
      },
    });

    const list = await listManagedAccounts(manager);
    expect(list.find((account) => account.id === manager.id)).toMatchObject({
      hasPasskey: true,
      hasTotp: false,
    });
    expect(list.find((account) => account.id === partner.id)).toMatchObject({
      hasPasskey: false,
      hasTotp: false,
    });
    expect(list.find((account) => account.id === withApp.id)).toMatchObject({
      hasPasskey: false,
      hasTotp: true,
    });
    expect(JSON.stringify(list)).not.toContain("secret-credential");
    expect(await managedAccount(manager, partner.id)).toMatchObject({
      hasPasskey: false,
      hasTotp: false,
    });
  });
});
