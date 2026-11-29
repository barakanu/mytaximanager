import {
  accountThrottleIdentity,
  decoyDigest,
  temporaryPasswordHasExpired,
  typedThrottleIdentity,
} from "@mtm/platform/security";
import { flagGuessablePassword, restorePasswordAtCurrentCost } from "./accounts/credentials";
import { recordSignInFailure } from "../audit/access";
import { findAccountForSignIn } from "./accounts/lookup";
import { type CredentialCheck, refused } from "./credential-check";
import {
  credentialCheckAdmitted,
  reserveSignInAttempt,
  settleSuccessfulSignIn,
  verifyReserved,
} from "./sign-in-limit";

/**
 * Signing in with a password.
 *
 * The whole decision lives here rather than in the server action, so the order
 * that makes it safe — reserve, verify, settle — is a thing a test can hold
 * down against a real database.
 *
 * Failures never say which half was wrong. Distinguishing "unknown address"
 * from "wrong password" would turn the form into a way to discover who holds an
 * account, and the people who use this application already know.
 */

interface SignedInWithPassword {
  readonly userId: string;
  readonly locale: string;
  /** The password is a temporary one; the holder must choose their own first. */
  readonly mustChangePassword: boolean;
  /**
   * The digest the session must open against: the one verified, or the
   * work-factor upgrade of that same password this sign-in wrote. `openSession`
   * refuses when the account carries any other by then — a password changed
   * between the verify and the cookie must not leave a session for the old one.
   */
  readonly passwordHash: string;
}

export async function signInWithPassword(
  identifier: string,
  password: string,
  clientAddress?: string | null,
): Promise<CredentialCheck<SignedInWithPassword>> {
  // Before the lookup. A flood that is already past the burst must not become
  // a read per request either, and a shed check says nothing about the account.
  if (!credentialCheckAdmitted()) return refused("auth.busy");

  // Looked up before the attempt is reserved, so the window is the account's
  // however it was named: a handle and an address are two ways to type one
  // account, and must not be two sets of eight guesses. An identifier that
  // names nobody keeps a window of its own, beside the address's — in a
  // namespace of its own too, because this field accepts any string: typed
  // bare, `account:<id>` would land in that account's window and lock its
  // holder out without ever naming them.
  const account = await findAccountForSignIn(identifier);
  const identity = account
    ? accountThrottleIdentity(account.id)
    : typedThrottleIdentity(identifier);

  const reservation = await reserveSignInAttempt(identity, clientAddress);
  if (!reservation.allowed) {
    return refused("auth.tooManyAttempts", {
      params: { minutes: reservation.retryAfterMinutes },
    });
  }

  // The hash is verified even for an unknown account, so a missing account
  // cannot be told apart from a wrong password by how long the reply takes.
  const matches = await verifyReserved(
    reservation,
    password,
    account?.passwordHash ?? decoyDigest(),
  );
  // Turned away before anything was compared, the attempt handed back: that is
  // not a verdict on the password either.
  if (typeof matches !== "boolean") return matches;

  // The reservation stands: this attempt was a guess, and it is counted.
  // Both halves write a row, so one is not told from the other by the write.
  // The text that was typed is not in it.
  if (!account || !matches) {
    await recordSignInFailure({
      account: account ? { id: account.id } : null,
      result: account ? "mismatch" : "unknown",
    });
    return refused("auth.invalidCredentials");
  }

  await settleSuccessfulSignIn(identity, reservation);

  // Only said once the password is right, so a deactivated account cannot be
  // discovered by guessing at it.
  if (!account.isActive) {
    await recordSignInFailure({ account, result: "disabled" });
    return refused("auth.accountDisabled");
  }

  // Likewise only for the right password: a temporary one past its lifetime
  // opens nothing, and the holder is told to ask for another.
  if (
    account.mustChangePassword &&
    temporaryPasswordHasExpired(account.temporaryPasswordExpiresAt)
  ) {
    await recordSignInFailure({ account, result: "temporary-expired" });
    return refused("auth.temporaryPasswordExpired");
  }

  // Signing in is the only moment the plaintext is in hand, so it is the only
  // moment a digest stored at an older work factor can be brought up to the
  // current one, and the only moment a password already stored can be found
  // too easy to guess. Failure of the upgrade is not a failure to sign in.
  // Whether the digest still stands is not asked here: `openSession` asks it
  // once, inside the transaction that writes the session, where the answer
  // cannot go stale.
  const mustChangePassword = await flagGuessablePassword(
    account.id,
    password,
    [account.username, account.email],
    account.mustChangePassword,
  );
  const upgradedTo = await restorePasswordAtCurrentCost(account.id, account.passwordHash, password);

  return {
    ok: true,
    userId: account.id,
    locale: account.locale,
    mustChangePassword,
    passwordHash: upgradedTo ?? account.passwordHash,
  };
}
