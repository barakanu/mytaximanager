import { Prisma, prisma } from "@mtm/database";
import { AppError } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import {
  SIGN_IN_ACCOUNT_MAX_ATTEMPTS,
  SIGN_IN_IP_MAX_ATTEMPTS,
  SIGN_IN_MAX_ATTEMPTS,
  SIGN_IN_WINDOW_MS,
  admitCredentialCheck,
  combineVerdicts,
  hashSignInClientAddress,
  hashSignInIdentity,
  hashSignInSource,
  reauthThrottleIdentity,
  sourceKeyPrefix,
  verdictForReservation,
  verifySecret,
  type RateLimitVerdict,
} from "@mtm/platform/security";
import { type CredentialRefused, refused } from "./credential-check";

/**
 * Sign-in and unlock throttle, persisted so a restart cannot reset it.
 *
 * The algorithm is in `@mtm/platform/security`. This module is the store.
 *
 * An attempt is reserved before the secret is verified, never recorded after:
 * counting failures once they have happened let a burst of guesses all read
 * "under the limit" and all be verified, however many there were. Each
 * reservation is one statement that increments the window and returns it, so
 * PostgreSQL's row lock is what orders the burst.
 *
 * A flood is turned away before that statement (`credentialCheckAdmitted`).
 * The windows stay the lockout; the bucket only keeps a flood from becoming
 * one write per request. A minute of either refusal is one log line, with
 * nothing in it that names an account.
 */

/** How often one kind of pressure is written. A flood must not fill the log. */
const PRESSURE_LOG_MS = 60_000;

const pressureLoggedAt = new Map<string, number>();

function warnAuthPressure(event: "auth.throttled" | "auth.shed" | "auth.busy", now: number): void {
  const previous = pressureLoggedAt.get(event);
  if (previous !== undefined && now - previous < PRESSURE_LOG_MS) return;
  pressureLoggedAt.set(event, now);
  log("warn", event, {});
}

/** Forgets which pressure was logged, so one test does not silence the next. */
export function resetAuthPressureForTests(): void {
  pressureLoggedAt.clear();
}

/**
 * Whether this process will start another credential check.
 *
 * Refused, nothing is reserved and the caller answers `auth.busy`: a shed
 * check is not a guess, and an unlock must not forget its device because the
 * process was busy.
 */
export function credentialCheckAdmitted(now = Date.now()): boolean {
  if (admitCredentialCheck(now)) return true;
  warnAuthPressure("auth.shed", now);
  // The answer the client sees is `auth.busy`. The shed line stays so an
  // existing grep still matches; this is the name an alert should use.
  warnAuthPressure("auth.busy", now);
  return false;
}

/** One window an attempt was counted in. */
interface CountedWindow {
  readonly identityHash: string;
  readonly firstAttemptAt: Date;
}

export interface AttemptReservation extends RateLimitVerdict {
  /**
   * Windows that counted this attempt and let it through. Handed back by
   * `releaseAttempt` when the attempt turns out not to be a guess.
   */
  readonly counted: readonly CountedWindow[];
  /**
   * How many attempts the first window — the account's, or the device's — has
   * counted, this one included. For a caller that must act on the last guess a
   * window allows rather than on the refusal after it.
   */
  readonly attemptsInWindow: number;
}

/**
 * Reserves one password attempt, for the identity and the address it came from.
 *
 * The identity is the account's (`accountThrottleIdentity`) when the identifier
 * names one, and the identifier itself when it names nobody — so guesses at an
 * account share one window however it was named.
 *
 * With an address, three windows: the identity from that address (eight), the
 * identity from anywhere (`SIGN_IN_ACCOUNT_MAX_ATTEMPTS`) and the address
 * across identities (forty). A stranger who spends the eight fills only their
 * own; the holder, from any other address, still signs in. Without one, the
 * identity alone holds the eight, as there is nothing else to tell callers
 * apart by.
 *
 * Refused when any window is already full. A refusal does not count against
 * the others: an address that has sprayed forty identities must not also
 * spend the attempts of the account it happened to name last.
 */
export async function reserveSignInAttempt(
  identity: string,
  clientAddress?: string | null,
  now: Date = new Date(),
): Promise<AttemptReservation> {
  if (!clientAddress) {
    return reserve(
      [{ identityHash: hashSignInIdentity(identity), maxAttempts: SIGN_IN_MAX_ATTEMPTS }],
      now,
    );
  }
  return reserve(
    [
      {
        identityHash: hashSignInSource(identity, clientAddress),
        maxAttempts: SIGN_IN_MAX_ATTEMPTS,
      },
      { identityHash: hashSignInIdentity(identity), maxAttempts: SIGN_IN_ACCOUNT_MAX_ATTEMPTS },
      {
        identityHash: hashSignInClientAddress(clientAddress),
        maxAttempts: SIGN_IN_IP_MAX_ATTEMPTS,
      },
    ],
    now,
  );
}

/**
 * Reserves one attempt at a signed-in account's own password.
 *
 * For every place that asks for the current password again — changing it,
 * setting an unlock code, confirming an act that cannot be undone. Without it a
 * session left open, or stolen, could guess at the password as fast as the
 * server would verify.
 */
export async function reserveReauthAttempt(
  userId: string,
  now: Date = new Date(),
): Promise<AttemptReservation> {
  return reserve(
    [
      {
        identityHash: hashSignInIdentity(reauthThrottleIdentity(userId)),
        maxAttempts: SIGN_IN_MAX_ATTEMPTS,
      },
    ],
    now,
  );
}

/**
 * Reserves one unlock-code attempt on a device, and on the address it came from.
 *
 * The key is whatever the caller derived for the device; it shares the table
 * with account identifiers and must be prefixed so the two cannot collide.
 *
 * The address ceiling is the same one sign-in applies, and it matters more
 * here: a device key is derived from a cookie the caller wrote itself, so
 * without it one address could invent a fresh key per request and never fill
 * any window — spending a scrypt derivation each time, until the process-wide
 * limiter is full and the manager's own sign-in comes back "busy".
 */
export async function reserveUnlockAttempt(
  deviceKey: string,
  clientAddress?: string | null,
  now: Date = new Date(),
): Promise<AttemptReservation> {
  const windows: { identityHash: string; maxAttempts: number }[] = [
    { identityHash: hashSignInIdentity(deviceKey), maxAttempts: SIGN_IN_MAX_ATTEMPTS },
  ];
  if (clientAddress) {
    windows.push({
      identityHash: hashSignInClientAddress(clientAddress),
      maxAttempts: SIGN_IN_IP_MAX_ATTEMPTS,
    });
  }
  return reserve(windows, now);
}

/** How many requests of one kind a subject, or an address, may make per window. */
const REQUEST_SUBJECT_MAX = 5;
const REQUEST_ADDRESS_MAX = 20;

/**
 * Reserves one request of a kind that costs the platform something and asks
 * for no password: a link sent to an address, a fleet opened. Five per
 * subject (the identifier a link is asked for) and twenty per address in the
 * sign-in window; the scope keeps each kind's windows apart from sign-in's.
 * Nothing is handed back: these are not guesses that might turn out right.
 */
export async function reserveRequestAttempt(
  scope: "password-reset" | "signup",
  subject: string | null,
  clientAddress?: string | null,
  now: Date = new Date(),
): Promise<RateLimitVerdict> {
  const windows: { identityHash: string; maxAttempts: number }[] = [];
  if (subject) {
    windows.push({
      identityHash: hashSignInIdentity(`${scope}:${subject.trim().toLowerCase()}`),
      maxAttempts: REQUEST_SUBJECT_MAX,
    });
  }
  if (clientAddress) {
    windows.push({
      identityHash: hashSignInIdentity(`${scope}-address:${clientAddress}`),
      maxAttempts: REQUEST_ADDRESS_MAX,
    });
  }
  if (windows.length === 0) return { allowed: true, retryAfterMinutes: 0 };
  return reserve(windows, now);
}

/** Every window is reserved at one instant: the one the attempt arrived at. */
async function reserve(
  windows: readonly { identityHash: string; maxAttempts: number }[],
  now: Date,
): Promise<AttemptReservation> {
  // Not in parallel on purpose: each statement holds one row lock and releases
  // it on return, so two requests can never hold the two rows crosswise.
  const reserved: { window: CountedWindow; verdict: RateLimitVerdict; attempts: number }[] = [];
  for (const { identityHash, maxAttempts } of windows) {
    const window = await reserveWindow(identityHash, maxAttempts, now);
    const verdict = verdictForReservation(
      { attempts: window.attempts, firstAttemptAt: window.firstAttemptAt.getTime() },
      now.getTime(),
      maxAttempts,
    );
    reserved.push({
      window: { identityHash, firstAttemptAt: window.firstAttemptAt },
      verdict,
      attempts: window.attempts,
    });
  }

  const verdict = reserved
    .map((entry) => entry.verdict)
    .reduce((stricter, next) => combineVerdicts(stricter, next), {
      allowed: true,
      retryAfterMinutes: 0,
    });
  const counted = reserved.filter((entry) => entry.verdict.allowed).map((entry) => entry.window);
  const attemptsInWindow = reserved[0]?.attempts ?? 0;

  if (!verdict.allowed) {
    warnAuthPressure("auth.throttled", now.getTime());
    await releaseAttempt({ ...verdict, counted, attemptsInWindow });
    return { ...verdict, counted: [], attemptsInWindow };
  }
  return { ...verdict, counted, attemptsInWindow };
}

/**
 * Counts one attempt in a window, in a single statement — the window rule
 * itself, so concurrent reservations cannot lose each other.
 *
 * A window older than `SIGN_IN_WINDOW_MS` starts again at one. Otherwise the
 * count goes up and the start is kept — but never past one beyond the limit:
 * an attempt refused is not a guess, and saturating keeps a flood from running
 * the counter up into a number that means nothing.
 */
async function reserveWindow(
  identityHash: string,
  maxAttempts: number,
  now: Date,
): Promise<{ attempts: number; firstAttemptAt: Date }> {
  const windowStart = new Date(now.getTime() - SIGN_IN_WINDOW_MS);
  const ceiling = maxAttempts + 1;

  const rows = await prisma.$queryRaw<{ attempts: number; firstAttemptAt: Date }[]>(Prisma.sql`
    INSERT INTO sign_in_attempts ("identityHash", "attempts", "firstAttemptAt")
    VALUES (${identityHash}, 1, ${now})
    ON CONFLICT ("identityHash") DO UPDATE SET
      "attempts" = CASE
        WHEN sign_in_attempts."firstAttemptAt" <= ${windowStart} THEN 1
        ELSE LEAST(sign_in_attempts."attempts" + 1, ${ceiling}::integer)
      END,
      "firstAttemptAt" = CASE
        WHEN sign_in_attempts."firstAttemptAt" <= ${windowStart} THEN ${now}
        ELSE sign_in_attempts."firstAttemptAt"
      END
    RETURNING "attempts", "firstAttemptAt"
  `);
  const row = rows[0];
  if (!row) throw new Error("sign_in_attempts upsert returned no row");
  return row;
}

/**
 * Hands a reserved attempt back.
 *
 * For an attempt that was not a guess: the limiter refused to verify it, or it
 * was refused by another window. Only the window it was counted in is touched —
 * a window that has since elapsed and restarted is left alone.
 */
export async function releaseAttempt(reservation: AttemptReservation): Promise<void> {
  for (const window of reservation.counted) {
    await prisma.$executeRaw(Prisma.sql`
      UPDATE sign_in_attempts
      SET "attempts" = GREATEST("attempts" - 1, 0)
      WHERE "identityHash" = ${window.identityHash}
        AND "firstAttemptAt" = ${window.firstAttemptAt}
    `);
  }
}

/**
 * Verifies a secret an attempt has already been reserved for: whether it
 * matched, or the busy refusal when the limiter turned the check away.
 *
 * When nothing was compared — the limiter's line was full, or the derivation
 * itself would not run — the attempt is handed back rather than left standing
 * as a guess: a busy or broken server must not lock people out. Busy is an
 * answer for the person (`auth.busy`); anything else goes on up as it came, a
 * fault the caller logs, never a "wrong password".
 */
export async function verifyReserved(
  reservation: AttemptReservation,
  secret: string,
  stored: string,
): Promise<boolean | CredentialRefused> {
  try {
    return await verifySecret(secret, stored);
  } catch (error) {
    await releaseAttempt(reservation);
    if (error instanceof AppError && error.messageKey === "auth.busy") return refused("auth.busy");
    throw error;
  }
}

/**
 * Settles a reservation whose secret was right.
 *
 * The identity's windows — from anywhere, and from each address — are dropped:
 * the person has proved who they are. The address's window only gets its one
 * attempt back — clearing it would let somebody holding one valid account
 * reset the address ceiling between guesses at every other.
 */
export async function settleSuccessfulSignIn(
  identity: string,
  reservation: AttemptReservation,
): Promise<void> {
  const prefix = sourceKeyPrefix(identity);
  const identityHash = hashSignInIdentity(identity);
  await clearStoredSignInAttempts(identity);
  await releaseAttempt({
    ...reservation,
    counted: reservation.counted.filter(
      (window) => window.identityHash !== identityHash && !window.identityHash.startsWith(prefix),
    ),
  });
}

/** Drops every window of an identity: from anywhere, and from each address. */
export async function clearStoredSignInAttempts(identity: string): Promise<void> {
  await prisma.signInAttempt.deleteMany({
    where: {
      OR: [
        { identityHash: hashSignInIdentity(identity) },
        { identityHash: { startsWith: sourceKeyPrefix(identity) } },
      ],
    },
  });
}

/** Drops windows that have fully elapsed, so the table cannot grow unbounded. */
export async function purgeExpiredSignInAttempts(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.signInAttempt.deleteMany({
    where: { firstAttemptAt: { lte: new Date(now.getTime() - SIGN_IN_WINDOW_MS) } },
  });
  return count;
}
