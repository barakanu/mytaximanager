import type { AuditAction } from "@mtm/domain";
import { asOperator } from "./operators";
import { signInPressureOf } from "./support";

/**
 * What the console shows of the platform's security: the accounts a sign-in
 * block holds right now, and the trail of acts on access across every fleet —
 * refusals, resets, passkeys, sessions closed — with everything an operator
 * did, read through a definer function (`platform_security_events`) that
 * refuses anyone else.
 */

/** The acts the security trail lists, whoever did them. */
const SECURITY_ACTIONS = [
  "SIGN_IN_FAILED",
  "UNLOCK_FAILED",
  "MFA_FAILED",
  "AUTHORIZATION_DENIED",
  "PASSWORD_CHANGED",
  "PASSWORD_RESET",
  "RESET_LINK_SENT",
  "SIGN_IN_UNBLOCKED",
  "SESSIONS_CLOSED",
  "SESSION_REVOKED",
  "DEVICE_FORGOTTEN",
  "PIN_SET",
  "PIN_CLEARED",
  "WEBAUTHN_REGISTERED",
  "WEBAUTHN_REMOVED",
  "TOTP_REGISTERED",
  "TOTP_REMOVED",
  "OPERATOR_GRANTED",
  "OPERATOR_REVOKED",
] as const satisfies readonly AuditAction[];

/** Events per page of the trail. */
const SECURITY_PAGE = 50;

interface SecurityEvent {
  readonly id: string;
  readonly occurredAt: Date;
  readonly action: AuditAction;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string | null;
  readonly actorId: string | null;
  readonly actorName: string | null;
  readonly actorRole: string | null;
  readonly fleetId: string | null;
  readonly fleetName: string | null;
  /** The account the act was on, when it was on one. */
  readonly subjectName: string | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/**
 * One page of the trail, newest first, before an instant (the newest when
 * null), and the instant the next page starts before — null on the last.
 */
export async function platformSecurityEvents(
  operatorId: string,
  before: Date | null = null,
): Promise<{ readonly events: SecurityEvent[]; readonly older: Date | null }> {
  const events = await asOperator(
    operatorId,
    (tx) =>
      tx.$queryRaw<SecurityEvent[]>`
        SELECT * FROM platform_security_events(
          ${[...SECURITY_ACTIONS]}::text[], ${before}::timestamptz, ${SECURITY_PAGE}::integer)`,
  );
  const last = events.at(-1);
  return { events, older: last && events.length === SECURITY_PAGE ? last.occurredAt : null };
}

export interface BlockedAccount {
  readonly id: string;
  readonly name: string;
  readonly username: string | null;
  readonly email: string | null;
  readonly attempts: number;
  readonly blockedUntil: Date;
}

/** The accounts a full sign-in window refuses right now, the longest block first. */
export async function platformBlockedAccounts(
  operatorId: string,
  now: Date = new Date(),
): Promise<BlockedAccount[]> {
  const accounts = await asOperator(operatorId, (tx) =>
    tx.user.findMany({
      where: { erasedAt: null },
      select: { id: true, name: true, username: true, email: true },
    }),
  );
  const pressure = await signInPressureOf(
    accounts.map((account) => account.id),
    now,
  );
  const blocked: BlockedAccount[] = [];
  for (const account of accounts) {
    const window = pressure.get(account.id);
    if (window?.blockedUntil) {
      blocked.push({ ...account, attempts: window.attempts, blockedUntil: window.blockedUntil });
    }
  }
  return blocked.sort((a, b) => b.blockedUntil.getTime() - a.blockedUntil.getTime());
}

/** How far back the console's live pressure window looks. */
const SECURITY_PRESSURE_HOURS = 1;

export interface SecurityPressure {
  readonly windowHours: typeof SECURITY_PRESSURE_HOURS;
  readonly signInFailed: number;
  readonly mfaFailed: number;
  readonly authorizationDenied: number;
  readonly exports: number;
}

/**
 * Counts of the signals an operator should watch, over the last hour.
 *
 * Nothing exports these to an alerting system and nothing pages on them: the
 * console is where a person reads the catalogue (docs/security/security-events.md).
 */
export async function platformSecurityPressure(
  operatorId: string,
  now: Date = new Date(),
): Promise<SecurityPressure> {
  const since = new Date(now.getTime() - SECURITY_PRESSURE_HOURS * 60 * 60 * 1000);
  const rows = await asOperator(
    operatorId,
    (tx) =>
      tx.$queryRaw<{ action: string; n: number }[]>`
        SELECT * FROM platform_security_pressure(${since}::timestamptz)`,
  );
  const count = (action: string) => rows.find((row) => row.action === action)?.n ?? 0;
  return {
    windowHours: SECURITY_PRESSURE_HOURS,
    signInFailed: count("SIGN_IN_FAILED"),
    mfaFailed: count("MFA_FAILED"),
    authorizationDenied: count("AUTHORIZATION_DENIED"),
    exports: count("EXPORT"),
  };
}
