import nodemailer, { type Transporter } from "nodemailer";
import { fleetSettings } from "../shared/fleet-settings";

/**
 * Outbound email: the weekly digest, the reminders a push could not carry, and
 * the platform's own messages (`platform-mail.ts`).
 *
 * Email rather than push for the partners: they read the figures when they sit
 * down, not when their phone buzzes, and an email waits patiently in an inbox.
 *
 * Leaving SMTP_HOST empty disables sending cleanly. That is a supported
 * configuration, not a failure — a deployment with no mail server should still
 * run, and should say so in the logs rather than throwing every Monday.
 *
 * Timeouts are short on purpose: a stuck SMTP must not block the worker's
 * Monday tick past the next job.
 */

/** Connect + greeting + socket, in milliseconds. */
const SMTP_TIMEOUT_MS = 10_000;

let cached: Transporter<unknown> | null | undefined;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function flag(value: string | undefined): boolean | undefined {
  const normalised = value?.trim().toLowerCase();
  if (normalised === "true" || normalised === "1") return true;
  if (normalised === "false" || normalised === "0") return false;
  return undefined;
}

export interface SmtpTransportOptions {
  readonly host: string;
  readonly port: number;
  /** Implicit TLS from the first byte (port 465, or `SMTP_SECURE=true`). */
  readonly secure: boolean;
  /**
   * STARTTLS is required, not merely attempted. Without it nodemailer upgrades
   * only when the server offers to, so anyone between the worker and the relay
   * who strips the offer reads the credentials and the digest in clear.
   */
  readonly requireTLS: boolean;
}

/**
 * How to reach the relay, from the environment.
 *
 * Encrypted either way: implicit TLS on 465 or with `SMTP_SECURE=true`,
 * mandatory STARTTLS otherwise. `SMTP_REQUIRE_TLS=false` turns the requirement
 * off only for a relay on loopback (a local test catcher), where there is
 * no wire to read; for any other host it is ignored.
 */
export function smtpTransportOptions(
  environment: NodeJS.ProcessEnv = process.env,
): SmtpTransportOptions | null {
  const host = environment.SMTP_HOST?.trim();
  if (!host) return null;

  const port = Number(environment.SMTP_PORT ?? 587);
  const secure = flag(environment.SMTP_SECURE) ?? port === 465;
  const optedOut = flag(environment.SMTP_REQUIRE_TLS) === false;
  const loopback = LOOPBACK_HOSTS.has(host.toLowerCase());
  return { host, port, secure, requireTLS: !secure && !(optedOut && loopback) };
}

function transporter(): Transporter<unknown> | null {
  if (cached !== undefined) return cached;

  const options = smtpTransportOptions();
  if (!options) {
    cached = null;
    return null;
  }

  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;

  // Nodemailer's factory is flagged as clear-text HTTP (S5332); the options
  // always set `secure` or `requireTLS` (see smtpTransportOptions).
  // NOSONAR typescript:S5332 — SMTP with TLS, not HTTP
  cached = nodemailer.createTransport({
    ...options,
    ...(user && pass ? { auth: { user, pass } } : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
  return cached;
}

/** Clears the cached transporter so tests can change SMTP_* mid-suite. */
export function resetEmailTransportForTests(): void {
  cached = undefined;
}

/**
 * Sends through the given transporter instead of SMTP until reset.
 *
 * For suites that need to see what would be sent, or make a send fail; build
 * one with `nodemailer.createTransport({ jsonTransport: true })` or a custom
 * transport. `SMTP_HOST` must still be set for `isEmailConfigured`.
 */
export function useEmailTransportForTests(transport: Transporter<unknown>): void {
  cached = transport;
}

export interface EmailMessage {
  /**
   * Everyone on this list sees everyone else on it. Scheduled messages send one
   * email per person for exactly that reason.
   */
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
}

/**
 * The address mail is sent from: `SMTP_FROM`'s, written bare or as
 * `Name <address>`. The address is the deployment's, like the relay; the name
 * is the fleet's, a setting a manager changes (`FleetSettings.mailSenderName`),
 * so a name written in `SMTP_FROM` is not read.
 */
export function senderAddress(from: string | undefined = process.env.SMTP_FROM): string {
  const value = from?.trim() ?? "";
  const bracketed = /<([^<>\s]+)>$/.exec(value);
  if (bracketed?.[1]) return bracketed[1];
  return value === "" ? "no-reply@localhost" : value;
}

export async function sendEmail(
  message: EmailMessage,
  /**
   * The name the mail is signed with. A fleet's mail is signed with the name
   * its manager set (`FleetSettings.mailSenderName`); the platform's own —
   * a password link, a receipt, a signup — passes the product's name, since
   * it is sent outside any fleet.
   */
  senderName?: string,
): Promise<{ sent: boolean }> {
  const transport = transporter();
  if (!transport || message.to.length === 0) return { sent: false };

  const name = senderName ?? (await fleetSettings()).mailSenderName;
  await transport.sendMail({
    // Nodemailer quotes and encodes the name itself; the settings refuse one
    // that could close it or start another header.
    from: { name, address: senderAddress() },
    to: [...message.to],
    subject: message.subject,
    text: message.text,
  });
  return { sent: true };
}

/**
 * Whether mail can go out: read from the same parse the transport is built
 * from, so the two cannot disagree. A host of blanks is no host — before, it
 * passed this check while the transport refused it, and the weekly digest was
 * recorded as delivered with everyone "unreachable".
 */
export function isEmailConfigured(): boolean {
  return smtpTransportOptions() !== null;
}
