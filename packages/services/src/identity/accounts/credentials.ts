import { type Prisma, prisma } from "@mtm/database";
import { passwordIsGuessable } from "@mtm/domain";
import { conflict, errorName, invalidInput, notFound } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import {
  accountThrottleIdentity,
  generateTemporaryPassword,
  hashSecret,
  needsRehash,
  temporaryPasswordExpiry,
  temporaryPasswordHasExpired,
} from "@mtm/platform/security";
import { recordAuditEvent } from "../../audit/events";
import type { Actor } from "../../shared/actor";
import { assertActiveManager } from "../authorization";
import { refusalError } from "../credential-check";
import { assertPasswordMayBeStored } from "../password-policy";
import { verifyCurrentPassword } from "../reauth";
import { clearStoredSignInAttempts } from "../sign-in-limit";
import { purgeTotpCredentials } from "../totp-credentials";
import { purgeWebAuthnCredentials } from "../webauthn-credentials";
import { closeAccountChannels } from "../close-channels";
import { accountErased, lockAccount, refuseSharedPerson } from "./lookup";

/**
 * An account's password: brought up to the current work factor, changed by its
 * holder, or replaced by a manager with a temporary one.
 *
 * Each of the three guards its write on the digest it read, so a password
 * changed in the meantime is never overwritten by one chosen against it.
 */

/**
 * Puts a temporary password on an account and closes everything established
 * under the old one: sessions, trusted devices, the unlock code, push
 * subscriptions and every passkey. The next sign-in reaches the
 * change-password screen and nothing else. Recorded as `PASSWORD_RESET`,
 * with who did it and why.
 *
 * The caller has checked who may do it, locked the account and derived the
 * digest outside the transaction.
 */
export async function applyTemporaryPassword(
  tx: Prisma.TransactionClient,
  target: {
    readonly id: string;
    readonly pinHash: string | null;
    readonly mustChangePassword: boolean;
  },
  passwordHash: string,
  by: {
    readonly actorId: string;
    readonly method: "manager" | "operator";
    readonly reason?: string;
    /** Null for the platform's own act; omitted, the fleet the request is in. */
    readonly fleetId?: null;
  },
): Promise<void> {
  await tx.user.update({
    where: { id: target.id },
    data: {
      passwordHash,
      pinHash: null,
      mustChangePassword: true,
      temporaryPasswordExpiresAt: temporaryPasswordExpiry(),
    },
  });
  const closed = await closeAccountChannels(tx, target.id);
  const passkeysRemoved = await purgeWebAuthnCredentials(tx, target.id, {
    actorId: by.actorId,
    reason: "password-reset",
    fleetId: by.fleetId,
  });
  const totpRemoved = await purgeTotpCredentials(tx, target.id, {
    actorId: by.actorId,
    reason: "password-reset",
    fleetId: by.fleetId,
  });
  await recordAuditEvent(tx, {
    fleetId: by.fleetId,
    actorId: by.actorId,
    action: "PASSWORD_RESET",
    entityType: "User",
    entityId: target.id,
    reason: by.reason ?? null,
    before: { hadPin: target.pinHash !== null, mustChangePassword: target.mustChangePassword },
    after: {
      hadPin: false,
      mustChangePassword: true,
      sessionsClosed: closed.sessions,
      devicesForgotten: closed.devices,
      pushSubscriptionsRemoved: closed.subscriptions,
      passkeysRemoved,
      totpRemoved,
      method: by.method,
    },
  });
}

/**
 * Re-stores a password at the current work factor, if it was stored at an older one.
 *
 * Signing in is the only moment the plaintext exists in the process, so it is
 * the only moment a raised cost can reach a digest already on disk. Without
 * this, raising the factor would apply to accounts created afterwards and to
 * nothing else — which is to say, to nothing.
 *
 * Returns the digest this call wrote, or `null` when it wrote nothing (already
 * current, a concurrent change won the guard, or the upgrade failed). Sign-in
 * needs the value: "we upgraded" alone cannot tell our new digest from a third
 * one written afterwards.
 *
 * Never fails the sign-in it rides along with: the person typed the right
 * password, and a storage upgrade that could not be written is a thing to log,
 * not a reason to refuse them.
 */
export async function restorePasswordAtCurrentCost(
  userId: string,
  storedHash: string,
  password: string,
): Promise<string | null> {
  try {
    // Inside the guard, not before it: `needsRehash` reads the configured work
    // factor, and a deployment that has misconfigured it must not have a valid
    // sign-in refused by the upgrade that rides along with it.
    if (!needsRehash(storedHash)) return null;

    const passwordHash = await hashSecret(password);
    // Guarded on the digest that was verified: a password changed between the
    // check and this write must not be overwritten by the old one.
    const { count } = await prisma.user.updateMany({
      where: { id: userId, passwordHash: storedHash },
      data: { passwordHash },
    });
    return count > 0 ? passwordHash : null;
  } catch (error) {
    log("error", "auth.rehash.failed", { error: errorName(error) });
    return null;
  }
}

/**
 * Persists that a password which just matched is too easy to guess.
 *
 * The plaintext exists only for this request. Without a flag on the account,
 * the next request would open the books: the session reads the account, not
 * the password. An account that already has to choose a password — a temporary
 * one — is left as it is, expiry included, so the screen can still say which
 * kind of password it is replacing.
 *
 * Returns whether the session must stop at the change-password screen.
 * A code set under the guessable password is cleared with it: the database
 * refuses the flag while a code remains, and a code is not a second way in
 * once the password has to go.
 */
export async function flagGuessablePassword(
  userId: string,
  password: string,
  identifiers: readonly (string | null | undefined)[],
  alreadyRequired: boolean,
): Promise<boolean> {
  if (alreadyRequired || !passwordIsGuessable(password, identifiers)) return alreadyRequired;

  await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({
      where: { id: userId },
      select: { mustChangePassword: true, pinHash: true },
    });
    if (!existing || existing.mustChangePassword) return;

    const { count } = await tx.user.updateMany({
      where: { id: userId, mustChangePassword: false },
      data: { mustChangePassword: true, pinHash: null },
    });
    if (count === 0) return;

    const { count: devices } = await tx.trustedDevice.deleteMany({ where: { userId } });
    if (existing.pinHash === null && devices === 0) return;
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "PIN_CLEARED",
      entityType: "User",
      entityId: userId,
      before: { hasPin: existing.pinHash !== null },
      after: { hasPin: false, devicesForgotten: devices },
    });
  });
  return true;
}

/**
 * Replaces a password its holder knows: one's own, always.
 *
 * Also how a temporary password is retired: the holder types it as the current
 * one and chooses their own, which lifts `mustChangePassword`. A new password
 * that can be guessed is refused before the current one is checked, so the
 * refusal does not spend a re-authentication attempt.
 */
export async function changePassword(actor: Actor, current: string, next: string): Promise<void> {
  const userId = actor.id;
  if (current === next) {
    // Above all for a temporary password: "changing" it to itself would lift
    // the flag and leave a password somebody else has seen.
    throw invalidInput("validation.passwordUnchanged", "The new password is the current one");
  }

  const identity = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, email: true },
  });
  if (!identity) throw notFound("settings.account");
  await assertPasswordMayBeStored(next, [identity.username, identity.email], "next");

  // Reserved, verified and settled like a sign-in: a session left open must not
  // be a way to guess at the password it is about to replace.
  const check = await verifyCurrentPassword(userId, current);
  if (!check.ok) throw refusalError(check);
  const passwordHash = await hashSecret(next);

  // The unlock code, its device markers and the push subscriptions were
  // established under the old password. A password changed because it may have
  // been seen must not leave a four-digit way back in, nor a lost phone still
  // showing the fleet's reminders and digest.
  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        passwordHash: true,
        pinHash: true,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: true,
      },
    });
    if (!user) throw notFound("settings.account");
    // Still the digest that was verified: a reset landing between the check and
    // this write must not be overwritten by a password chosen against the one
    // it replaced.
    if (user.passwordHash !== check.passwordHash) {
      throw invalidInput(
        "auth.currentPasswordIncorrect",
        "The password changed during the request",
      );
    }
    // An expired temporary password cannot be exchanged for a chosen one either:
    // it has stopped being a key, and only a new reset makes another. Said only
    // to someone who typed it right, as sign-in does.
    if (user.mustChangePassword && temporaryPasswordHasExpired(user.temporaryPasswordExpiresAt)) {
      throw conflict("auth.temporaryPasswordExpired", "The temporary password has expired");
    }

    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        pinHash: null,
        mustChangePassword: false,
        temporaryPasswordExpiresAt: null,
      },
    });
    const closed = await closeAccountChannels(tx, userId);
    // Facts about the credentials, never the credentials: a hash in an
    // append-only table outlives the rotation meant to retire it.
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: userId,
      before: { hadPin: user.pinHash !== null, mustChangePassword: user.mustChangePassword },
      after: {
        hadPin: false,
        mustChangePassword: false,
        sessionsClosed: closed.sessions,
        devicesForgotten: closed.devices,
        pushSubscriptionsRemoved: closed.subscriptions,
      },
    });
  });
}

export interface TemporaryPasswordIssued {
  /** Shown once, to the manager who asked for it. Only its digest is stored. */
  readonly temporaryPassword: string;
}

/**
 * Gives another account a temporary password.
 *
 * For the partner abroad who forgot theirs, or a second manager: until now the
 * only way back for them was erasing the account. The password is generated
 * here, never typed by the manager, and handed back once for them to pass on.
 *
 * Everything established under the old password goes — sessions, trusted
 * devices, the unlock code, push subscriptions, and every passkey — because a
 * reset is as often "somebody else knows it" as "I forgot it", and a passkey
 * enrolled by an attacker must not outlive the temporary password. The account
 * is flagged so that the next sign-in reaches the change-password screen and
 * nothing else, then the enrollment gate, and the holder ends up with a
 * password nobody but them has seen.
 *
 * Not for one's own account: a manager who knows their password changes it,
 * and one who does not is not signed in. The sole manager locked out uses the
 * break-glass script (`packages/database/scripts/reset-password.ts`).
 *
 * Not for a person who also sits in another fleet. The password, the sessions
 * and the passkeys are the person's, and a reset here would close the other
 * fleet too. They change the password themselves.
 */
export async function resetAccountPassword(
  targetUserId: string,
  actor: Actor,
): Promise<TemporaryPasswordIssued> {
  if (targetUserId === actor.id) {
    throw conflict("settings.resetOwnPassword", "Change your own password instead of resetting it");
  }
  // Checked before hashing, so an account without the right cannot make the
  // server spend a derivation; checked again inside, against a demotion racing
  // this request.
  await assertActiveManager(prisma, actor);

  const temporaryPassword = generateTemporaryPassword();
  // Derived before the transaction opens, like every other hash here.
  const passwordHash = await hashSecret(temporaryPassword);

  await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    await lockAccount(tx, targetUserId);

    const target = await tx.user.findUnique({
      where: { id: targetUserId },
      select: {
        username: true,
        email: true,
        pinHash: true,
        mustChangePassword: true,
        erasedAt: true,
      },
    });
    if (!target) throw notFound("settings.account");
    const seat = await tx.membership.findUnique({
      where: { fleetId_userId: { fleetId: actor.fleetId, userId: targetUserId } },
      select: { id: true },
    });
    if (!seat) throw notFound("settings.account");
    if (target.erasedAt) throw accountErased();
    await refuseSharedPerson(tx, targetUserId, actor.fleetId, actor.id, "identity");

    await applyTemporaryPassword(tx, { id: targetUserId, ...target }, passwordHash, {
      actorId: actor.id,
      method: "manager",
    });
  });

  // Whoever needed the reset has most likely spent their window trying to
  // remember; the temporary password should work the moment it is handed over.
  // The window is the account's, however it was named at the sign-in form.
  await clearStoredSignInAttempts(accountThrottleIdentity(targetUserId));

  return { temporaryPassword };
}
