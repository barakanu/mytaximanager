import {
  type AppError,
  credentialCheckBusy,
  invalidInput,
  tooManyRequests,
} from "@mtm/domain/errors";

/**
 * How a credential check says no.
 *
 * Signing in, unlocking with the code and typing one's password again are
 * three checks with one kind of answer: a secret that does not match is what
 * a guess is expected to produce, not a fault. So all three return the
 * refusal, in this one shape, and throw only when something is broken. Before,
 * sign-in returned a union, the unlock threw a class of its own and the second
 * look at the password threw an `AppError`, and the web read each its own way.
 *
 * "Busy" is one of the answers: when the process-wide scrypt limiter turns a
 * check away, nothing was compared and the attempt was handed back, and the
 * person is told to try again in a moment.
 */

/** Every sentence a credential check may answer with. */
type CredentialRefusalKey =
  | "auth.invalidCredentials"
  | "auth.accountDisabled"
  | "auth.temporaryPasswordExpired"
  | "auth.tooManyAttempts"
  | "auth.busy"
  | "auth.pinIncorrect"
  | "auth.pinLockedOut"
  | "auth.currentPasswordIncorrect";

export interface CredentialRefused {
  readonly ok: false;
  readonly messageKey: CredentialRefusalKey;
  /** The sentence's arguments: `minutes` to wait, for a spent window. */
  readonly params?: Readonly<Record<string, number>>;
  /**
   * The unlock code only: this browser's marker is gone, and the way back in
   * is the password.
   */
  readonly forgotten?: boolean;
}

/** What a check answers: what it let through, or why it did not. */
export type CredentialCheck<Accepted extends object> =
  (Accepted & { readonly ok: true }) | CredentialRefused;

export function refused(
  messageKey: CredentialRefusalKey,
  extra: Pick<CredentialRefused, "params" | "forgotten"> = {},
): CredentialRefused {
  return { ok: false, messageKey, ...extra };
}

/**
 * The refusal as the error a write raises when the password it asked for on
 * the way was not accepted — changing the password, setting the code.
 *
 * A spent window stays a 429 and a busy limiter a 503, so a device or a form
 * reads them as "later" rather than "wrong".
 */
export function refusalError(refusal: CredentialRefused): AppError {
  switch (refusal.messageKey) {
    case "auth.tooManyAttempts":
      return tooManyRequests(refusal.messageKey, "Too many password attempts", refusal.params);
    case "auth.busy":
      return credentialCheckBusy();
    default:
      return invalidInput(refusal.messageKey, "The password was not accepted", refusal.params);
  }
}
