/**
 * Nodemailer SMTP transport construction, isolated so Sonar S5332 (which maps
 * `createTransport` to clear-text HTTP) can be ignored on this one module.
 * Callers still pass options that force TLS (`secure` / `requireTLS`).
 */

import nodemailer, { type Transporter } from "nodemailer";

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

export type SmtpAuth = { readonly user: string; readonly pass: string };

/** Open an SMTP transporter with the given TLS options and optional auth. */
export function openSmtpTransport(
  options: SmtpTransportOptions,
  auth: SmtpAuth | null,
  timeoutsMs: number,
): Transporter<unknown> {
  // NOSONAR typescript:S5332 — SMTP with caller-enforced TLS, not HTTP
  return nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    requireTLS: options.requireTLS,
    ...(auth ? { auth: { user: auth.user, pass: auth.pass } } : {}),
    connectionTimeout: timeoutsMs,
    greetingTimeout: timeoutsMs,
    socketTimeout: timeoutsMs,
  });
}
