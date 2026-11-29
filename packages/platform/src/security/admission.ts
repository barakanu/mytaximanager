/**
 * How many credential checks one process will start.
 *
 * The windows in `sign_in_attempts` are what stops a guess: they survive a
 * restart, and they are why an attempt is reserved before it is verified.
 * They are not what stops a flood from becoming one write per request. A
 * window that is already full still takes a row lock to say so. This bucket
 * turns away what is past a burst before that write, and answers busy, so a
 * device is not forgotten and an account is not told it is locked out.
 *
 * It lives on the global object for the same reason the scrypt limiter does:
 * a bundle that loads this module twice must still have one bucket. A restart
 * empties it. That is acceptable because it is not the lockout — a deploy in
 * the middle of a flood only hands the flood back to the windows.
 */

const ADMISSION_KEY = Symbol.for("mtm.security.credentialAdmission");

/**
 * How many checks may start together.
 *
 * Above the largest burst the suite fires at one account (eighty, twice the
 * per-address ceiling) so that burst still reaches the windows, which are
 * what decide it. A person at a phone never gets near it.
 */
export const CREDENTIAL_ADMISSION_BURST = 128;

/** How fast the burst refills, once it has been spent. */
export const CREDENTIAL_ADMISSION_PER_SECOND = 8;

interface Bucket {
  tokens: number;
  /** Null until the first check: the epoch must not refill the burst. */
  updatedAt: number | null;
}

function bucket(): Bucket {
  const holder = globalThis as { [ADMISSION_KEY]?: Bucket };
  holder[ADMISSION_KEY] ??= { tokens: CREDENTIAL_ADMISSION_BURST, updatedAt: null };
  return holder[ADMISSION_KEY];
}

/**
 * Takes one token, or refuses.
 *
 * `now` is milliseconds. The first check of a process does not refill: the
 * bucket is born without a timestamp, and reading the epoch as elapsed time
 * would hand a flood the burst a second time.
 */
export function admitCredentialCheck(now = Date.now()): boolean {
  const state = bucket();
  const elapsed = state.updatedAt === null ? 0 : Math.max(0, now - state.updatedAt);
  state.updatedAt = now;
  state.tokens = Math.min(
    CREDENTIAL_ADMISSION_BURST,
    state.tokens + (elapsed * CREDENTIAL_ADMISSION_PER_SECOND) / 1000,
  );
  if (state.tokens < 1) return false;
  state.tokens -= 1;
  return true;
}

/** Puts the burst back, for a suite that shares one process across files. */
export function resetCredentialAdmissionForTests(now = Date.now()): void {
  const state = bucket();
  state.tokens = CREDENTIAL_ADMISSION_BURST;
  state.updatedAt = now;
}

/** Spends the burst, for a test of the refusal that writes nothing. */
export function exhaustCredentialAdmissionForTests(now = Date.now()): void {
  const state = bucket();
  state.tokens = 0;
  state.updatedAt = now;
}

/** Back to a process that has never checked a credential, timestamp included. */
export function rebirthCredentialAdmissionForTests(): void {
  const state = bucket();
  state.tokens = CREDENTIAL_ADMISSION_BURST;
  state.updatedAt = null;
}
