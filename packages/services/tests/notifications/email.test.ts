import { describe, expect, it, vi } from "vitest";
import {
  isEmailConfigured,
  senderAddress,
  sendEmail,
  smtpTransportOptions,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import { createManager, resetDatabase } from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * Email is optional infrastructure. These tests pin the short-circuit behaviour
 * so a deployment without SMTP still reports a clean "not sent" rather than
 * throwing on every Monday digest.
 *
 * The environment is stubbed, never assigned: `vi.stubEnv` is undone after
 * every test (`tests/support/reset-module-state.ts`), with the cached
 * transport, so nothing set here reaches the next file.
 */

describe("isEmailConfigured", () => {
  it("is false when SMTP_HOST is unset", () => {
    vi.stubEnv("SMTP_HOST", undefined);
    expect(isEmailConfigured()).toBe(false);
  });

  it("is true when SMTP_HOST is set", () => {
    vi.stubEnv("SMTP_HOST", "smtp.example.test");
    expect(isEmailConfigured()).toBe(true);
  });

  it("agrees with the transport on a host of blanks: no host at all", () => {
    vi.stubEnv("SMTP_HOST", "   ");
    expect(smtpTransportOptions()).toBeNull();
    expect(isEmailConfigured()).toBe(false);
  });
});

describe("sendEmail", () => {
  it("does not send when mail is not configured", async () => {
    vi.stubEnv("SMTP_HOST", undefined);
    await expect(
      sendEmail({ to: ["partner@example.com"], subject: "Digest", text: "Hello" }),
    ).resolves.toEqual({ sent: false });
  });

  it("does not send when the recipient list is empty", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.example.test");
    await expect(sendEmail({ to: [], subject: "Digest", text: "Hello" })).resolves.toEqual({
      sent: false,
    });
  });

  it("sends under the name the settings give, from the deployment's address", async () => {
    await resetDatabase();
    const manager = await createManager();
    await updateFleetSettings({ mailSenderName: "Demo Fleet", reason: "our name" }, manager);
    vi.stubEnv("SMTP_HOST", "smtp.example.test");
    vi.stubEnv("SMTP_FROM", "MyTaxiManager <fleet@example.test>");
    const mailbox = new Mailbox();
    useEmailTransportForTests(mailbox.transport());

    await sendEmail({ to: ["partner@example.com"], subject: "Digest", text: "Hello" });
    expect(mailbox.senders).toEqual([{ name: "Demo Fleet", address: "fleet@example.test" }]);
  });
});

describe("senderAddress", () => {
  it("reads the address from SMTP_FROM, bare or behind a name", () => {
    expect(senderAddress("MyTaxiManager <fleet@example.test>")).toBe("fleet@example.test");
    expect(senderAddress(" fleet@example.test ")).toBe("fleet@example.test");
    expect(senderAddress("")).toBe("no-reply@localhost");
  });
});

describe("smtpTransportOptions", () => {
  it("is nothing without a host", () => {
    expect(smtpTransportOptions({})).toBeNull();
    expect(smtpTransportOptions({ SMTP_HOST: "  " })).toBeNull();
  });

  it("requires STARTTLS on the submission port rather than merely trying it", () => {
    expect(smtpTransportOptions({ SMTP_HOST: "smtp.example.com" })).toEqual({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      requireTLS: true,
    });
  });

  it("uses implicit TLS on 465, or when asked to on another port", () => {
    expect(smtpTransportOptions({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "465" })).toMatchObject(
      { secure: true, requireTLS: false },
    );
    expect(
      smtpTransportOptions({
        SMTP_HOST: "smtp.example.com",
        SMTP_PORT: "2465",
        SMTP_SECURE: "true",
      }),
    ).toMatchObject({ port: 2465, secure: true, requireTLS: false });
  });

  it("lets TLS be switched off only for a relay on loopback", () => {
    expect(
      smtpTransportOptions({
        SMTP_HOST: "localhost",
        SMTP_PORT: "1025",
        SMTP_REQUIRE_TLS: "false",
      }),
    ).toMatchObject({ secure: false, requireTLS: false });
    expect(smtpTransportOptions({ SMTP_HOST: "127.0.0.1", SMTP_REQUIRE_TLS: "0" })).toMatchObject({
      requireTLS: false,
    });
    // Anywhere else the opt-out is ignored: there is a wire to read.
    expect(
      smtpTransportOptions({ SMTP_HOST: "smtp.example.com", SMTP_REQUIRE_TLS: "false" }),
    ).toMatchObject({ requireTLS: true });
  });
});
