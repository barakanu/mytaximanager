import { prisma } from "@mtm/database";
import { PASSWORD_RESET_LIFETIME_MINUTES } from "@mtm/domain";
import { conflict, tooManyRequests } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import {
  accountThrottleIdentity,
  createOpaqueToken,
  digestOpaqueToken,
  hashSecret,
} from "@mtm/platform/security";
import { recordAuditEvent } from "../audit/events";
import { appOrigin, sendPlatformMail } from "../notifications/platform-mail";
import { setActor } from "../shared/fleet-context";
import { lockAccount } from "./accounts/lookup";
import { closeAccountChannels } from "./close-channels";
import { assertPasswordMayBeStored } from "./password-policy";
import { clearStoredSignInAttempts, reserveRequestAttempt } from "./sign-in-limit";
import { purgeTotpCredentials } from "./totp-credentials";
import { purgeWebAuthnCredentials } from "./webauthn-credentials";

/**
 * A forgotten password, recovered by a link sent to the account's address.
 *
 * Asking says the same thing whether an account matched or not, so the form
 * is no way to learn who has an account. The link is good once, for
 * `PASSWORD_RESET_LIFETIME_MINUTES`; only its digest is stored.
 *
 * Choosing the new password does what a manager's reset does: every session,
 * trusted device, unlock code, push subscription and passkey goes, since a
 * forgotten password is as often a lost phone as a lapse of memory. The next
 * sign-in enrols a passkey again. The holder is told by mail that it changed.
 *
 * An account with no address has no link to receive: its manager issues a
 * temporary password, as before.
 */

const LIFETIME_MS = PASSWORD_RESET_LIFETIME_MINUTES * 60_000;

/**
 * Sends a link to choose a new password, when `identifier` names an active
 * account that has an address. Says nothing about whether it did.
 */
export async function requestPasswordReset(
  identifier: string,
  options: { readonly clientAddress?: string | null } = {},
  now: Date = new Date(),
): Promise<void> {
  const needle = identifier.trim().toLowerCase();
  if (!needle) return;
  const verdict = await reserveRequestAttempt(
    "password-reset",
    needle,
    options.clientAddress ?? null,
    now,
  );
  if (!verdict.allowed) {
    throw tooManyRequests("auth.resetThrottled", "Too many links asked for", {
      minutes: verdict.retryAfterMinutes,
    });
  }

  const user = await prisma.user.findFirst({
    where: {
      OR: [{ username: needle }, { email: needle }],
      isActive: true,
      erasedAt: null,
      email: { not: null },
    },
    select: { id: true, email: true, locale: true, name: true },
  });
  if (!user?.email) {
    log("info", "auth.reset.requested", { matched: false });
    return;
  }

  await sendPasswordResetLink({ ...user, email: user.email }, now);
  log("info", "auth.reset.requested", { matched: true });
}

/**
 * Writes a link for this account and mails it: the one the holder asked for,
 * or one a platform operator sends. One link at a time, so a new one retires
 * the one sent before. Whether the relay took the mail is the answer.
 */
export async function sendPasswordResetLink(
  user: {
    readonly id: string;
    readonly email: string;
    readonly locale: string;
    readonly name: string;
  },
  now: Date = new Date(),
): Promise<boolean> {
  const token = createOpaqueToken();
  await prisma.$transaction(async (tx) => {
    await tx.passwordReset.deleteMany({ where: { userId: user.id } });
    await tx.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash: digestOpaqueToken(token),
        expiresAt: new Date(now.getTime() + LIFETIME_MS),
      },
    });
  });
  return sendPlatformMail("passwordReset", user.email, user.locale, {
    name: user.name,
    link: `${appOrigin()}/reset-password/${token}`,
    minutes: PASSWORD_RESET_LIFETIME_MINUTES,
  });
}

async function liveReset(token: string, now: Date) {
  const reset = await prisma.passwordReset.findUnique({
    where: { tokenHash: digestOpaqueToken(token) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      user: {
        select: {
          name: true,
          username: true,
          email: true,
          locale: true,
          isActive: true,
          erasedAt: true,
        },
      },
    },
  });
  if (!reset || reset.expiresAt.getTime() <= now.getTime()) return null;
  if (!reset.user.isActive || reset.user.erasedAt) return null;
  return reset;
}

/** Whose password a link would change, or null for a link that no longer works. */
export async function passwordResetHolder(
  token: string,
  now = new Date(),
): Promise<{ readonly name: string } | null> {
  const reset = await liveReset(token, now);
  return reset ? { name: reset.user.name } : null;
}

/** Sets the password a link was sent for, and closes everything opened under the old one. */
export async function completePasswordReset(
  token: string,
  password: string,
  now = new Date(),
): Promise<{ readonly userId: string }> {
  const reset = await liveReset(token, now);
  if (!reset) throw conflict("auth.resetLinkInvalid", "This link no longer works");
  const { user, userId } = reset;
  await assertPasswordMayBeStored(password, [user.username, user.email]);
  const passwordHash = await hashSecret(password);

  await prisma.$transaction(async (tx) => {
    // The person's own sessions and devices are theirs to close under RLS.
    await setActor(tx, userId);
    await lockAccount(tx, userId);
    const { count } = await tx.passwordReset.deleteMany({ where: { id: reset.id } });
    // Used by another tab in the meantime: one link, one password.
    if (count === 0) throw conflict("auth.resetLinkInvalid", "This link was already used");
    await tx.passwordReset.deleteMany({ where: { userId } });
    const before = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { pinHash: true, mustChangePassword: true },
    });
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
    const passkeysRemoved = await purgeWebAuthnCredentials(tx, userId, {
      actorId: userId,
      reason: "password-reset",
    });
    const totpRemoved = await purgeTotpCredentials(tx, userId, {
      actorId: userId,
      reason: "password-reset",
    });
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: userId,
      action: "PASSWORD_RESET",
      entityType: "User",
      entityId: userId,
      before: { hadPin: before.pinHash !== null, mustChangePassword: before.mustChangePassword },
      after: {
        hadPin: false,
        mustChangePassword: false,
        sessionsClosed: closed.sessions,
        devicesForgotten: closed.devices,
        pushSubscriptionsRemoved: closed.subscriptions,
        passkeysRemoved,
        totpRemoved,
        method: "email",
      },
    });
  });
  await clearStoredSignInAttempts(accountThrottleIdentity(userId));
  await sendPlatformMail("passwordChanged", user.email, user.locale, {
    name: user.name,
    signIn: `${appOrigin()}/sign-in`,
  });
  return { userId };
}

/** Forgets links that can no longer be used. The worker's daily sweep. */
export async function purgeExpiredPasswordResets(now = new Date()): Promise<number> {
  const { count } = await prisma.passwordReset.deleteMany({ where: { expiresAt: { lte: now } } });
  return count;
}
