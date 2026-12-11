import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmEmailVerification,
  purgeExpiredEmailVerifications,
  sendOwnEmailVerification,
} from "../../src/identity/email-verification";
import { signupFleet } from "../../src/identity/signup";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import { db, resetDatabase } from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * An address is proved by a link, and the books do not wait on it. Changing
 * the address forgets the proof; a link for the old address no longer works.
 */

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

function tokenIn(text: string): string {
  const match = /\/verify-email\/([A-Za-z0-9_-]+)/.exec(text);
  if (!match?.[1]) throw new Error("no verification link");
  return match[1];
}

async function openFleet() {
  return signupFleet({
    name: "Ada",
    fleetName: "Proof cabs",
    username: "ada-proof",
    email: "ada-proof@example.test",
    password: "correct-horse-battery-staple",
    timeZone: "UTC",
    currencyCode: "XOF",
  });
}

describe("confirmEmailVerification", () => {
  it("proves the address the link was sent to, once", async () => {
    const opened = await openFleet();
    const token = tokenIn(mailbox.to("ada-proof@example.test").at(-1)!.text);
    await expect(confirmEmailVerification(token)).resolves.toEqual({
      email: "ada-proof@example.test",
    });
    const user = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    await expect(confirmEmailVerification(token)).rejects.toMatchObject({
      messageKey: "auth.emailVerifyInvalid",
    });
  });

  it("refuses a link after the address changes", async () => {
    const opened = await openFleet();
    const token = tokenIn(mailbox.to("ada-proof@example.test").at(-1)!.text);
    await db.user.update({
      where: { id: opened.userId },
      data: { email: "other@example.test" },
    });
    await expect(confirmEmailVerification(token)).rejects.toMatchObject({
      messageKey: "auth.emailVerifyInvalid",
    });
  });

  it("does not send a link for an address already proved, or for none", async () => {
    const opened = await openFleet();
    const token = tokenIn(mailbox.to("ada-proof@example.test").at(-1)!.text);
    await confirmEmailVerification(token);
    mailbox.sent = [];
    await expect(sendOwnEmailVerification({ id: opened.userId })).resolves.toBe(false);
    expect(mailbox.sent).toHaveLength(0);
  });

  it("drops a link once its week is over", async () => {
    await openFleet();
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect(await purgeExpiredEmailVerifications(later)).toBe(1);
    expect(await db.emailVerification.count()).toBe(0);
  });
});
