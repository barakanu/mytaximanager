/**
 * Sign-in throttling.
 *
 * A fixed window per identity (and optionally per client address). The
 * identities, the limits and the verdict on a counted window live here, with
 * no I/O. The window itself is one SQL statement in the store
 * (`reserveWindow` in `packages/services/src/identity/sign-in-limit.ts`),
 * tested there against a real database: it lives in PostgreSQL
 * (`sign_in_attempts`) so a process restart cannot reset the counter — that is
 * the whole point of a throttle.
 *
 * Identity is the primary key: the manager and partners share few addresses
 * but sit behind mobile networks that rotate IPs. Address is a secondary
 * cap so a single IP cannot spray many identities forever.
 *
 * When the address is known, the strict window is the identity *from that
 * address*, not the identity alone. Keyed on the account alone, eight wrong
 * passwords from anyone — every quarter of an hour, forever — kept its holder
 * out, right password or not: a lockout anyone who knew a handle could hold.
 * The account keeps a ceiling of its own across every address, above what one
 * address may spend (`SIGN_IN_IP_MAX_ATTEMPTS`), so no single address can
 * reach it, and many addresses together still cannot guess without bound.
 *
 * Attempts are reserved before anything is verified, not recorded after a
 * failure. Check-then-verify-then-record leaves a gap as wide as a scrypt
 * derivation: a burst of guesses fired together all read "under the limit"
 * before the first failure is written, and every one of them is verified. Once
 * the count includes the attempt being decided, the database's row lock orders
 * the burst and only the first `maxAttempts` go through. A correct secret
 * clears the identity's window; an attempt that turned out not to be a guess
 * (nothing was verified) is handed back. Handing back has no pure form here:
 * it is one statement in the store (`releaseAttempt` in
 * `packages/services/src/identity/sign-in-limit.ts`) — one off the window the
 * attempt was counted in, never below zero — and is tested there.
 *
 * Identifiers and addresses are never stored. Only SHA-256 digests are, so a
 * leaked table of failed attempts does not become a list of accounts or IPs.
 *
 * There is no in-process fallback. A counter held in a variable is reset by
 * every deployment and every crash, which is exactly when a throttle is worth
 * having; offering one at all would invite something to reach for it.
 */

import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";

export const SIGN_IN_MAX_ATTEMPTS = 8;
/**
 * Looser than the identity's ceiling: an office behind one NAT shares an
 * address, and one person mistyping must not lock everybody else out.
 */
export const SIGN_IN_IP_MAX_ATTEMPTS = 40;
/**
 * One identity across every address. Above `SIGN_IN_IP_MAX_ATTEMPTS` on
 * purpose: an address refused by its own ceiling can never fill this one, so
 * locking an account out takes more than one address.
 */
export const SIGN_IN_ACCOUNT_MAX_ATTEMPTS = 100;
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

export interface RateLimitVerdict {
  readonly allowed: boolean;
  /** Whole minutes before the next attempt is accepted. */
  readonly retryAfterMinutes: number;
}

interface SignInWindow {
  readonly attempts: number;
  readonly firstAttemptAt: number;
}

/**
 * Digest used as the persistence key. Never store the identifier itself.
 *
 * CodeQL traces paths that name a password into this call and calls SHA-256 an
 * insufficient password hash. It is not hashing a password: the input is a
 * throttle identity (account id, typed handle, reauth key), and a fast
 * deterministic digest is what makes the lookup a single indexed read. Secrets
 * go through `hashSecret` / `verifySecret` (scrypt). Silenced here rather than
 * in the workflow, so the reason sits next to the code it excuses.
 */
export function hashSignInIdentity(identity: string): string {
  return createHash("sha256").update(`id:${identity.trim().toLowerCase()}`).digest("hex"); // codeql[js/insufficient-password-hash]
}

/**
 * The throttle identity of an account that exists: its id.
 *
 * Not whatever was typed to name it. An account with both a handle and an
 * address, keyed on the typed identifier, had two windows — eight guesses by
 * handle and eight more by address in the same quarter of an hour. Prefixed for
 * its kind, as every identity here is, so two kinds cannot share a row.
 */
export function accountThrottleIdentity(userId: string): string {
  return `account:${userId}`;
}

/**
 * The throttle identity of an identifier that names no account: what was typed.
 *
 * Prefixed like the derived identities, because the prefix `hashSignInIdentity`
 * adds is the same for all of them — a bare typed string sits in no namespace
 * at all. Sign-in accepts any string of up to two hundred characters, so
 * without this, `account:<id>` typed into the form would land in that account's
 * own window and lock its holder out without ever naming them.
 */
export function typedThrottleIdentity(identifier: string): string {
  return `typed:${identifier}`;
}

/**
 * The throttle identity for re-typing one's own password while signed in:
 * changing it, setting an unlock code, confirming an irreversible act.
 *
 * Its own window rather than the sign-in one: a session that guesses at the
 * password it is being asked for must not also lock its owner out of signing
 * in, and signing in must not reset the guesses a stolen session has spent.
 */
export function reauthThrottleIdentity(userId: string): string {
  return `reauth:${userId}`;
}

/**
 * The throttle identity of a trusted device: the digest of its marker.
 *
 * Digested on the way in, unlike the three above, because a device marker is a
 * live bearer credential and the other three are an id or a typed string — a
 * throttle row must not be somewhere a marker can be read back from. Hex here,
 * base64url where the marker itself is stored, so the two can never be
 * mistaken for one another.
 *
 * The prefix `pin:` is load-bearing and is not to be tidied into `device:`:
 * the windows of trusted devices in the field are keyed on it.
 */
export function deviceThrottleIdentity(token: string): string {
  return `pin:${createHash("sha256").update(token).digest("hex")}`;
}

/**
 * Digest of one identity *from one address*: the key of the strict window.
 *
 * The identity's own digest, then the address's, so every window an identity
 * has — from anywhere, and from each address — shares one prefix, and
 * `sourceKeyPrefix` finds them all: whatever clears an identity (a correct
 * password, a reset) clears its windows from every address too, without the
 * addresses ever being stored. Built on an already-prefixed identity, so it
 * inherits its namespace: a typed identifier cannot reach an account's window
 * through it.
 */
export function hashSignInSource(identity: string, address: string): string {
  const from = createHash("sha256")
    .update(`from:${throttledAddress(address)}`)
    .digest("hex");
  return `${sourceKeyPrefix(identity)}${from}`;
}

/** What every `hashSignInSource` key of one identity starts with. */
export function sourceKeyPrefix(identity: string): string {
  return `${hashSignInIdentity(identity)}:`;
}

/** Digest of a client address. Prefixed so it cannot collide with an identity. */
export function hashSignInClientAddress(address: string): string {
  return createHash("sha256")
    .update(`ip:${throttledAddress(address)}`)
    .digest("hex");
}

/**
 * The part of an address a throttle window belongs to.
 *
 * An IPv4 address is one client. An IPv6 client is handed a whole /64 and
 * picks any of its 2^64 addresses per request, so keyed on the full address
 * each request would open a fresh window; keyed on the /64, the network is
 * one client, as an IPv4 address is.
 */
export function throttledAddress(address: string): string {
  const trimmed = address.trim().toLowerCase();
  const withoutZone = trimmed.split("%")[0] ?? trimmed;
  if (!isIPv6(withoutZone)) return trimmed;
  const groups = expandIPv6(withoutZone);
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : trimmed;
}

/** The eight hextets of an IPv6 address, without leading zeros; null if malformed. */
function expandIPv6(address: string): string[] | null {
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const parse = (half: string | undefined): string[] => {
    if (!half) return [];
    const parts = half.split(":");
    const last = parts.at(-1);
    // An embedded IPv4 tail (`64:ff9b::192.0.2.1`) is the last two hextets.
    if (last?.includes(".")) {
      const octets = last.split(".").map(Number);
      parts.splice(
        -1,
        1,
        (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16),
        (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16),
      );
    }
    return parts;
  };
  const head = parse(halves[0]);
  const tail = parse(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  return groups.map((group) => Number.parseInt(group, 16).toString(16));
}

/** The verdict on an attempt the window already counts. */
export function verdictForReservation(
  window: SignInWindow,
  now: number,
  maxAttempts: number = SIGN_IN_MAX_ATTEMPTS,
): RateLimitVerdict {
  if (window.attempts <= maxAttempts) {
    return { allowed: true, retryAfterMinutes: 0 };
  }

  const remainingMs = Math.max(0, SIGN_IN_WINDOW_MS - (now - window.firstAttemptAt));
  return {
    allowed: false,
    retryAfterMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
  };
}

/** The stricter of two verdicts wins (not allowed, longest wait). */
export function combineVerdicts(
  identity: RateLimitVerdict,
  address: RateLimitVerdict | null,
): RateLimitVerdict {
  if (!address) return identity;
  if (identity.allowed && address.allowed) {
    return { allowed: true, retryAfterMinutes: 0 };
  }
  return {
    allowed: false,
    retryAfterMinutes: Math.max(identity.retryAfterMinutes, address.retryAfterMinutes),
  };
}
