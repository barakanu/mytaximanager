/**
 * WebAuthn (passkeys) shared helpers.
 *
 * Registration and assertion live beside this file. Every account owes a
 * second factor (passkey or TOTP) and asserts one before a session opens.
 * `MTM_SKIP_WEBAUTHN_ENROLLMENT=1` (test suites only; refused in a deployment)
 * treats a missing credential as enrolled.
 */

import { prisma, type Prisma } from "@mtm/database";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { createOpaqueToken, digestOpaqueToken } from "@mtm/platform/security";
import { stampHolder } from "./holder";

const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const MFA_PENDING_LIFETIME_MS = 5 * 60 * 1000;

type Db = Prisma.TransactionClient | typeof prisma;

function webAuthnEnrollmentSkipped(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return environment.MTM_SKIP_WEBAUTHN_ENROLLMENT === "1";
}

async function accountHasPasskey(userId: string): Promise<boolean> {
  stampHolder(userId);
  return (await prisma.webAuthnCredential.count({ where: { userId } })) > 0;
}

async function accountHasVerifiedTotp(userId: string): Promise<boolean> {
  stampHolder(userId);
  return (
    (await prisma.totpCredential.count({
      where: { userId, verifiedAt: { not: null } },
    })) > 0
  );
}

/** Which second factors the account already holds. */
export async function accountMfaFactors(userId: string): Promise<{
  readonly passkey: boolean;
  readonly totp: boolean;
}> {
  const [passkey, totp] = await Promise.all([
    accountHasPasskey(userId),
    accountHasVerifiedTotp(userId),
  ]);
  return { passkey, totp };
}

export interface WebAuthnRpConfig {
  readonly rpID: string;
  readonly rpName: string;
  /** Canonical origin from `APP_URL` (creation and links). */
  readonly origin: string;
  /**
   * Origins accepted when verifying a response. On a loopback `APP_URL`, both
   * `localhost` and `127.0.0.1` (same port) are listed: the development server
   * used to advertise one spelling while `APP_URL` named the other, and
   * WebAuthn treats them as different sites.
   */
  readonly expectedOrigins: readonly string[];
}

/** Relying-party identity from `APP_URL`. A malformed origin refuses enrollment. */
export function webAuthnRpFromAppUrl(
  appUrl: string | undefined = process.env.APP_URL,
): WebAuthnRpConfig {
  if (!appUrl?.trim()) {
    throw new Error("APP_URL is required for WebAuthn");
  }
  let url: URL;
  try {
    url = new URL(appUrl);
  } catch {
    throw new Error("APP_URL must be an absolute URL for WebAuthn");
  }
  if (!url.hostname) throw new Error("APP_URL must include a hostname for WebAuthn");
  return {
    rpID: url.hostname,
    rpName: "MyTaxiManager",
    origin: url.origin,
    expectedOrigins: loopbackOrigins(url),
  };
}

/** The URL's origin, plus the other loopback spelling when the host is one. */
function loopbackOrigins(url: URL): readonly string[] {
  const primary = url.origin;
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return [primary];
  const alias = url.hostname === "localhost" ? "127.0.0.1" : "localhost";
  const port = url.port ? `:${url.port}` : "";
  const other = `${url.protocol}//${alias}${port}`;
  return primary === other ? [primary] : [primary, other];
}

/**
 * Whether this account must hold a second factor.
 *
 * Every account does. The argument and `db` stay so call sites that already
 * pass them keep compiling; neither is consulted.
 */
export async function accountRequiresSecondFactor(
  _userId?: string,
  _db: Db = prisma,
): Promise<boolean> {
  return true;
}

/**
 * Whether a signed-in account still owes enrollment of some second factor
 * because this account must hold one and has none.
 */
export async function accountNeedsMfaEnrollment(userId: string): Promise<boolean> {
  if (webAuthnEnrollmentSkipped()) return false;
  const factors = await accountMfaFactors(userId);
  if (factors.passkey || factors.totp) return false;
  return accountRequiresSecondFactor(userId);
}

/**
 * What a password sign-in asks for next: an assertion when the account holds a
 * second factor, enrollment when this account must hold one, or nothing.
 */
export async function mfaStepAfterPassword(userId: string): Promise<"assert" | "enroll" | "none"> {
  const factors = await accountMfaFactors(userId);
  if (factors.passkey || factors.totp) return "assert";
  if (webAuthnEnrollmentSkipped()) return "none";
  return (await accountRequiresSecondFactor(userId)) ? "enroll" : "none";
}

/** Second factors available for an MFA-pending cookie. */
export async function factorsForMfaPending(
  token: string,
  now: Date = new Date(),
): Promise<{ readonly passkey: boolean; readonly totp: boolean }> {
  const pending = await resolveMfaPending(token, now);
  return accountMfaFactors(pending.userId);
}

export function parseTransports(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  const transports = raw.split(",").filter(Boolean);
  return transports.length > 0 ? transports : undefined;
}

export async function storeChallenge(
  userId: string,
  purpose: "registration" | "authentication",
  challenge: string,
  now: Date,
): Promise<string> {
  stampHolder(userId);
  const id = createOpaqueToken();
  await prisma.webAuthnChallenge.create({
    data: {
      id,
      userId,
      purpose,
      challenge,
      expiresAt: new Date(now.getTime() + CHALLENGE_LIFETIME_MS),
    },
  });
  return id;
}

export async function takeChallenge(
  id: string,
  userId: string,
  purpose: "registration" | "authentication",
  now: Date,
): Promise<string> {
  stampHolder(userId);
  const row = await prisma.webAuthnChallenge.findUnique({ where: { id } });
  if (!row || row.userId !== userId || row.purpose !== purpose) {
    throw invalidInput("auth.mfa.challengeInvalid", "The WebAuthn challenge is not valid");
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    await prisma.webAuthnChallenge.deleteMany({ where: { id } });
    throw invalidInput("auth.mfa.challengeExpired", "The WebAuthn challenge has expired");
  }
  await prisma.webAuthnChallenge.deleteMany({ where: { id } });
  return row.challenge;
}

export interface MfaPendingOpened {
  readonly token: string;
  readonly expiresAt: Date;
  readonly userId: string;
}

export interface ResolvedMfaPending {
  readonly userId: string;
  readonly expectedPasswordHash: string;
  readonly tokenHash: string;
}

export async function openMfaPending(
  userId: string,
  expectedPasswordHash: string,
  now: Date = new Date(),
): Promise<MfaPendingOpened> {
  stampHolder(userId);
  const token = createOpaqueToken();
  const expiresAt = new Date(now.getTime() + MFA_PENDING_LIFETIME_MS);
  await prisma.mfaPending.create({
    data: {
      tokenHash: digestOpaqueToken(token),
      userId,
      expectedPasswordHash,
      expiresAt,
    },
  });
  return { token, expiresAt, userId };
}

export async function resolveMfaPending(token: string, now: Date): Promise<ResolvedMfaPending> {
  const tokenHash = digestOpaqueToken(token);
  // No holder is stamped yet: the row is what names them. A plain SELECT
  // would see nothing under RLS.
  const [row] = await prisma.$queryRaw<
    { userId: string; expectedPasswordHash: string; expiresAt: Date }[]
  >`SELECT "userId", "expectedPasswordHash", "expiresAt" FROM mfa_pending_by_token(${tokenHash})`;
  if (!row || row.expiresAt.getTime() <= now.getTime()) {
    if (row) {
      stampHolder(row.userId);
      await prisma.mfaPending.deleteMany({ where: { tokenHash } });
    }
    throw conflict("auth.mfa.pendingExpired", "The multi-factor step has expired");
  }
  stampHolder(row.userId);
  return {
    userId: row.userId,
    expectedPasswordHash: row.expectedPasswordHash,
    tokenHash,
  };
}

export async function purgeExpiredWebAuthnState(now: Date = new Date()): Promise<number> {
  // The worker holds no actor. A plain DELETE would match nothing under RLS.
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    SELECT purge_expired_mfa_state(${now}::timestamptz) AS count
  `;
  return row?.count ?? 0;
}
