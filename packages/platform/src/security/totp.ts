/**
 * Time-based one-time passwords (RFC 6238), HMAC-SHA1, 30 s, 6 digits.
 *
 * No external package: Node's `crypto` is enough. The secret is 20 random
 * bytes; apps receive it as base32 and as an `otpauth://` URI.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_SECRET_BYTES = 20;
/** Accept the previous, current and next windows (±1). */
const TOTP_WINDOW = 1;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Twenty random bytes for a new authenticator. */
export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

/** Encode raw secret bytes as base32 without padding (Authy / Google style). */
export function encodeTotpSecretBase32(secret: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of secret) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Decode a base32 secret (padding and case ignored). */
export function decodeTotpSecretBase32(encoded: string): Buffer {
  let withoutPad = encoded;
  while (withoutPad.endsWith("=")) withoutPad = withoutPad.slice(0, -1);
  const cleaned = withoutPad.toUpperCase().replace(/\s+/gu, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) {
      throw new Error("TOTP secret is not valid base32");
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** `otpauth://totp/…` URI an authenticator app imports. */
export function totpAuthUri(
  secret: Buffer,
  options: { readonly accountName: string; readonly issuer: string },
): string {
  const label = `${encodeURIComponent(options.issuer)}:${encodeURIComponent(options.accountName)}`;
  const params = new URLSearchParams({
    secret: encodeTotpSecretBase32(secret),
    issuer: options.issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Counter for a wall-clock instant. */
export function totpStepAt(now: Date = new Date()): bigint {
  return BigInt(Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS));
}

/** Six-digit code for one time-window counter. */
export function totpCodeAt(secret: Buffer, step: bigint): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(step);
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const truncated =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  const code = truncated % 10 ** TOTP_DIGITS;
  return code.toString().padStart(TOTP_DIGITS, "0");
}

export interface TotpVerification {
  readonly ok: true;
  readonly step: bigint;
}

/**
 * Accepts a code in the ±`TOTP_WINDOW` range around `now`.
 *
 * When `lastStep` is set, any step ≤ that value is refused (anti-replay).
 */
export function verifyTotpCode(
  secret: Buffer,
  code: string,
  options: {
    readonly now: Date;
    readonly lastStep?: bigint | null;
    readonly window?: number;
  },
): TotpVerification | { readonly ok: false } {
  const normalized = code.replace(/\s+/gu, "");
  if (!/^\d{6}$/u.test(normalized)) return { ok: false };

  const window = options.window ?? TOTP_WINDOW;
  const current = totpStepAt(options.now);
  const expected = Buffer.from(normalized, "utf8");

  for (let delta = -window; delta <= window; delta += 1) {
    const step = current + BigInt(delta);
    if (options.lastStep != null && step <= options.lastStep) continue;
    const candidate = Buffer.from(totpCodeAt(secret, step), "utf8");
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      return { ok: true, step };
    }
  }
  return { ok: false };
}
