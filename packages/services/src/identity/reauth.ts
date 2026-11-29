import { prisma } from "@mtm/database";
import { REAUTH_WINDOW_MINUTES } from "@mtm/domain";
import { notAuthenticated, notFound } from "@mtm/domain/errors";
import { decoyDigest, reauthThrottleIdentity } from "@mtm/platform/security";
import type { Actor } from "../shared/actor";
import { type CredentialCheck, refused } from "./credential-check";
import {
  clearStoredSignInAttempts,
  credentialCheckAdmitted,
  reserveReauthAttempt,
  verifyReserved,
} from "./sign-in-limit";

/**
 * Asking a signed-in person to step up again.
 *
 * A session lasts thirty days on purpose (`SESSION_LIFETIME_DAYS`, in the domain), which
 * makes it worth more to whoever finds a phone left unlocked. The few acts that
 * cannot be taken back — opening an account that may be a manager, handing out
 * a temporary password, erasing an account, closing the books — and the ones
 * that replace a credential ask for a fresh proof: the password, a passkey, or
 * a TOTP code. Any of those stamps the same short window on this session.
 *
 * A password check is throttled like a sign-in: the attempt is reserved, then
 * verified, then settled (`reauthThrottleIdentity`). Before, `changePassword`
 * and `setPin` called `verifySecret` directly, so an open session could guess at
 * its owner's password as fast as the server would answer.
 */

/**
 * How long a confirmed password covers further irreversible acts on the same
 * session: the domain's rule (`REAUTH_WINDOW_MINUTES`), which the screens also
 * name.
 */
export const REAUTH_WINDOW_MS = REAUTH_WINDOW_MINUTES * 60 * 1000;

/**
 * Verifies an account's current password under the re-authentication throttle.
 *
 * Accepted, it carries the digest that was verified, so a caller replacing it
 * can guard its write on that digest. Refused: `auth.tooManyAttempts` when the
 * window is full, `auth.currentPasswordIncorrect` when it does not match, and
 * `auth.busy` when the limiter turned the check away — in which case the
 * attempt was handed back, because nothing was compared.
 */
export async function verifyCurrentPassword(
  userId: string,
  password: string,
): Promise<CredentialCheck<{ readonly passwordHash: string }>> {
  if (!credentialCheckAdmitted()) return refused("auth.busy");

  const reservation = await reserveReauthAttempt(userId);
  if (!reservation.allowed) {
    return refused("auth.tooManyAttempts", {
      params: { minutes: reservation.retryAfterMinutes },
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  // Compared against a decoy for a missing account, so the time a refusal takes
  // says nothing either way.
  const matches = await verifyReserved(reservation, password, user?.passwordHash ?? decoyDigest());
  if (typeof matches !== "boolean") return matches;
  if (!user) throw notFound("settings.account");
  // The reservation stands: this attempt was a guess, and it is counted.
  if (!matches) return refused("auth.currentPasswordIncorrect");

  await clearStoredSignInAttempts(reauthThrottleIdentity(userId));
  return { ok: true, passwordHash: user.passwordHash };
}

/**
 * Stamps the re-authentication window on one of the actor's sessions.
 *
 * Used after a password, passkey or TOTP step-up. Stamped on the session, not
 * the account: confirming on the laptop vouches for nothing on the phone.
 */
export async function stampSessionReauth(
  actor: Actor,
  sessionId: string,
  now: Date = new Date(),
): Promise<{ readonly until: Date }> {
  const { count } = await prisma.session.updateMany({
    where: { id: sessionId, userId: actor.id },
    data: { reauthenticatedAt: now },
  });
  if (count === 0) throw notAuthenticated();
  return { until: new Date(now.getTime() + REAUTH_WINDOW_MS) };
}

/**
 * Confirms one's own password for one session, opening its re-authentication
 * window.
 *
 * Accepted, it says when the window closes.
 */
export async function confirmPassword(
  actor: Actor,
  sessionId: string,
  password: string,
  now: Date = new Date(),
): Promise<CredentialCheck<{ readonly until: Date }>> {
  const check = await verifyCurrentPassword(actor.id, password);
  if (!check.ok) return check;
  return { ok: true, ...(await stampSessionReauth(actor, sessionId, now)) };
}

/** Whether a session's last step-up still covers an irreversible act. */
export function isRecentlyReauthenticated(
  reauthenticatedAt: Date | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!reauthenticatedAt) return false;
  const elapsed = now - reauthenticatedAt.getTime();
  return elapsed >= 0 && elapsed < REAUTH_WINDOW_MS;
}
