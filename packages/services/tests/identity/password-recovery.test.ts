import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifySecret } from "@mtm/platform/security";
import {
  completePasswordReset,
  passwordResetHolder,
  purgeExpiredPasswordResets,
  requestPasswordReset,
} from "../../src/identity/password-recovery";
import { openSession, resolveSession } from "../../src/identity/sessions";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import { enterActor } from "@mtm/database";
import { asOwner, createUser, db, literal, resetDatabase } from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * A forgotten password, recovered through a link sent to the account's
 * address: the same answer whoever asks, one link at a time, good once, and
 * everything opened under the old password closed when the new one is set.
 */

const NEW_PASSWORD = "a-brand-new-long-secret";
let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  vi.stubEnv("APP_URL", "https://books.example.test");
  useEmailTransportForTests(mailbox.transport());
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEmailTransportForTests();
});

function linkIn(text: string): string {
  const match = /\/reset-password\/([A-Za-z0-9_-]+)/.exec(text);
  if (!match?.[1]) throw new Error(`No link in: ${text}`);
  return match[1];
}

async function account(email: string | null = "holder@example.test") {
  return createUser({
    role: "MANAGER",
    username: "holder",
    email,
    name: "Holder",
    password: "the-original-password",
  });
}

describe("requestPasswordReset", () => {
  it("sends one link to the account's address, found by handle or by address", async () => {
    await account();
    await requestPasswordReset("HOLDER");
    await requestPasswordReset("holder@example.test");
    const mails = mailbox.to("holder@example.test");
    expect(mails).toHaveLength(2);
    expect(mails[0]!.text).toContain("https://books.example.test/reset-password/");
    // Asking again retires the link sent before.
    expect(await db.passwordReset.count()).toBe(1);
    expect(await passwordResetHolder(linkIn(mails[0]!.text))).toBeNull();
    expect(await passwordResetHolder(linkIn(mails[1]!.text))).toEqual({ name: "Holder" });
  });

  it("says nothing, and sends nothing, for an unknown account or one without an address", async () => {
    await account(null);
    await expect(requestPasswordReset("nobody")).resolves.toBeUndefined();
    await expect(requestPasswordReset("holder")).resolves.toBeUndefined();
    await expect(requestPasswordReset("   ")).resolves.toBeUndefined();
    expect(mailbox.sent).toHaveLength(0);
    expect(await db.passwordReset.count()).toBe(0);
  });

  it("turns away a burst of requests for one account", async () => {
    await account();
    for (let index = 0; index < 5; index += 1) await requestPasswordReset("holder");
    await expect(requestPasswordReset("holder")).rejects.toMatchObject({
      messageKey: "auth.resetThrottled",
    });
  });
});

describe("completePasswordReset", () => {
  it("sets the password, closes every session and passkey, and says so by mail", async () => {
    const user = await account();
    const { token: sessionToken } = await openSession(user.id);
    enterActor(user.id);
    await db.webAuthnCredential.create({
      data: { userId: user.id, credentialId: "lost-phone", publicKey: "cHVibGlj" },
    });
    await requestPasswordReset("holder");
    const token = linkIn(mailbox.to("holder@example.test")[0]!.text);

    await completePasswordReset(token, NEW_PASSWORD);

    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await verifySecret(NEW_PASSWORD, stored.passwordHash)).toBe(true);
    expect(stored.mustChangePassword).toBe(false);
    expect(await resolveSession(sessionToken)).toBeNull();
    expect(await db.webAuthnCredential.count({ where: { userId: user.id } })).toBe(0);
    const trail = await db.auditEvent.findFirst({
      where: { entityId: user.id, action: "PASSWORD_RESET" },
    });
    expect(trail?.after).toMatchObject({ method: "email", passkeysRemoved: 1, sessionsClosed: 1 });
    expect(mailbox.to("holder@example.test")).toHaveLength(2);
  });

  it("works once", async () => {
    await account();
    await requestPasswordReset("holder");
    const token = linkIn(mailbox.to("holder@example.test")[0]!.text);
    await completePasswordReset(token, NEW_PASSWORD);
    await expect(completePasswordReset(token, "another-long-secret-here")).rejects.toMatchObject({
      messageKey: "auth.resetLinkInvalid",
    });
  });

  it("refuses an expired link, an unknown one and a guessable password", async () => {
    await account();
    await requestPasswordReset("holder");
    const token = linkIn(mailbox.to("holder@example.test")[0]!.text);
    await expect(completePasswordReset(token, "password123")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await expect(
      completePasswordReset("not-a-real-token-at-all", NEW_PASSWORD),
    ).rejects.toMatchObject({
      messageKey: "auth.resetLinkInvalid",
    });
    const later = new Date(Date.now() + 2 * 3600 * 1000);
    expect(await passwordResetHolder(token, later)).toBeNull();
    await expect(completePasswordReset(token, NEW_PASSWORD, later)).rejects.toMatchObject({
      messageKey: "auth.resetLinkInvalid",
    });
    expect(await purgeExpiredPasswordResets(later)).toBe(1);
  });

  it("refuses a link for an account deactivated since it was sent", async () => {
    const user = await account();
    await requestPasswordReset("holder");
    const token = linkIn(mailbox.to("holder@example.test")[0]!.text);
    await asOwner(`UPDATE users SET "isActive" = false WHERE id = ${literal(user.id)}`);
    await expect(completePasswordReset(token, NEW_PASSWORD)).rejects.toMatchObject({
      messageKey: "auth.resetLinkInvalid",
    });
  });
});
