import { prisma } from "@mtm/database";
import { TRUSTED_DEVICE_MFA_DAYS } from "@mtm/domain";
import { invalidInput, notFound } from "@mtm/domain/errors";
import { recordUnlockFailure } from "../audit/access";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import {
  createOpaqueToken,
  decoyDigest,
  deviceThrottleIdentity,
  digestOpaqueToken,
  hashSecret,
  SIGN_IN_MAX_ATTEMPTS,
} from "@mtm/platform/security";
import { lockAccount } from "./accounts/lookup";
import { bounded, USER_AGENT_MAX } from "./bounded";
import { type CredentialCheck, refused } from "./credential-check";
import {
  reserveUnlockAttempt,
  settleSuccessfulSignIn,
  verifyReserved,
  credentialCheckAdmitted,
} from "./sign-in-limit";

const TRUSTED_DEVICE_MFA_MS = TRUSTED_DEVICE_MFA_DAYS * 24 * 60 * 60 * 1000;

/**
 * Unlocking with a short code, on a device that has already proved it knows the
 * password.
 *
 * A four-digit code is not a password and is never treated as one. It works
 * only in combination with a device marker: the cookie's token establishes that
 * this is the same browser, the code that this is the same person. Neither half
 * is any use without the other, and the code is verified on the server, under
 * the same throttle as a password, so it cannot be attacked offline by whoever
 * picks the phone up.
 *
 * Why it exists at all: the manager types on a phone, outdoors, often with wet
 * hands. A long password at every opening is a password that ends up written on
 * the inside of the phone case.
 *
 * The marker deliberately survives signing out — that is the whole point of it.
 * It does not survive a password change, "sign out everywhere", or eight wrong
 * codes, each of which sends that device back to the password.
 */

export interface TrustedDeviceOwner {
  readonly userId: string;
  readonly name: string;
  readonly locale: string;
}

/**
 * The account a device marker belongs to, if the account still has a code.
 *
 * Returns nothing for a marker whose account was deactivated, had its code
 * removed, or no longer exists: in each case the only way back in is the
 * password.
 */
export async function resolveTrustedDevice(token: string): Promise<TrustedDeviceOwner | null> {
  const device = await prisma.trustedDevice.findUnique({
    where: { tokenHash: digestOpaqueToken(token) },
    select: {
      user: { select: { id: true, name: true, locale: true, isActive: true, pinHash: true } },
    },
  });

  if (!device || !device.user.isActive || device.user.pinHash === null) return null;
  return { userId: device.user.id, name: device.user.name, locale: device.user.locale };
}

interface Unlocked {
  readonly userId: string;
  /** The digest the code was compared with, for `openSession`'s `expectedPinHash`. */
  readonly pinHash: string;
  /**
   * The device's MFA stamp is older than `TRUSTED_DEVICE_MFA_DAYS`: assert a
   * second factor before opening a session. `passwordHash` is for the MFA
   * pending row (same shape as a password sign-in).
   */
  readonly needsMfa: boolean;
  readonly passwordHash: string;
}

/** Why the unlock failed, once a device was found: cleared code, wrong code, or closed account. */
function unlockFailureResult(
  pinHash: string | null,
  matches: boolean,
): "mismatch" | "no-code" | "inactive" {
  if (pinHash === null) return "no-code";
  if (!matches) return "mismatch";
  return "inactive";
}

/**
 * Verifies a code against the account the device belongs to.
 *
 * A refusal never says whether the device was unknown or the code was wrong.
 * The distinction would be worth nothing to the owner and everything to
 * somebody holding a phone that is not theirs.
 *
 * The attempt is reserved before the code is compared, so a burst of guesses
 * fired at once is cut off at the limit instead of all being verified against
 * a window that has not yet heard of any of them.
 *
 * Against the address as well as against the device, because the device half
 * of the key is a cookie the caller wrote: a marker nobody ever issued still
 * costs a decoy derivation, and only the address ceiling puts a number on how
 * many of those one caller may spend.
 */
export async function unlockWithPin(
  token: string,
  pin: string,
  clientAddress?: string | null,
  now: Date = new Date(),
): Promise<CredentialCheck<Unlocked>> {
  const identity = deviceThrottleIdentity(token);
  const tokenHash = digestOpaqueToken(token);

  if (!credentialCheckAdmitted()) return refused("auth.busy");

  const reservation = await reserveUnlockAttempt(identity, clientAddress, now);
  if (!reservation.allowed) {
    // The window is exhausted: this browser goes back to the password rather
    // than waiting it out and resuming the guesses. The window is left spent.
    // Clearing it opened a fresh one for a marker that is already worth
    // nothing: a guess reserved there was compared with a decoy and answered
    // "incorrect", so a locked-out browser heard two different things. It now
    // hears one, until the window lapses and the purge takes the row.
    //
    // Either window: an address that has spent its ceiling sends this browser
    // back to the password as well. That is the safe direction — the password
    // still opens the account — and forty attempts in a quarter of an hour
    // from one address is a flood, not a morning's work.
    await forgetDevice(token, null);
    return refused("auth.pinLockedOut", { forgotten: true });
  }

  const device = await prisma.trustedDevice.findUnique({
    where: { tokenHash },
    select: {
      mfaSatisfiedAt: true,
      user: { select: { id: true, isActive: true, pinHash: true, passwordHash: true } },
    },
  });

  const stored = device?.user.pinHash ?? decoyDigest();
  const matches = await verifyReserved(reservation, pin, stored);
  // Turned away before anything was compared (`auth.busy`): said on the code
  // form, and the device keeps its marker.
  if (typeof matches !== "boolean") return matches;

  if (!device || !device.user.isActive || device.user.pinHash === null || !matches) {
    // The reservation stands as the failure. The last wrong code the device's
    // window allows sends it back to the password now: were it kept, a window
    // that lapses would hand out eight more guesses every quarter of an hour,
    // for as long as the phone is in the wrong hands.
    if (device) {
      await recordUnlockFailure(device.user, unlockFailureResult(device.user.pinHash, matches));
    }
    if (reservation.attemptsInWindow >= SIGN_IN_MAX_ATTEMPTS) {
      await forgetDevice(token, null);
      return refused("auth.pinLockedOut", { forgotten: true });
    }
    return refused("auth.pinIncorrect");
  }

  // The device's window goes: the person has proved it is them. The address
  // only gets this one attempt back — an unlock that worked was never a guess,
  // but clearing its ceiling would let one good code reset it over and over.
  await settleSuccessfulSignIn(identity, reservation);
  // Guarded rather than assumed: a device forgotten while its code was being
  // compared — by the throttle, or from the settings screen — stays forgotten.
  const { count } = await prisma.trustedDevice.updateMany({
    where: { tokenHash },
    data: { lastUsedAt: now },
  });
  if (count === 0) return refused("auth.pinIncorrect", { forgotten: true });

  const needsMfa = now.getTime() - device.mfaSatisfiedAt.getTime() >= TRUSTED_DEVICE_MFA_MS;
  return {
    ok: true,
    userId: device.user.id,
    pinHash: device.user.pinHash,
    needsMfa,
    passwordHash: device.user.passwordHash,
  };
}

export interface PinSetResult {
  /** Handed to the browser once, and never stored in this form. */
  readonly deviceToken: string;
}

/**
 * Sets the code and trusts the browser it was set from.
 *
 * The caller has already stepped up (`requireRecentPassword`): a code is a
 * credential, and this is the moment a borrowed unlocked phone would be used
 * to create a way back in. Every other device that was already trusted stays
 * trusted: the code is the account's, not the device's. The new marker is MFA
 * satisfied now — the step-up that just ran vouches for it.
 */
export async function setPin(
  actor: Actor,
  pin: string,
  label?: string | null,
  now: Date = new Date(),
): Promise<PinSetResult> {
  const userId = actor.id;
  const token = createOpaqueToken();
  // The browser's own description of itself: a User-Agent, bounded like one.
  const deviceLabel = bounded(label, USER_AGENT_MAX);
  // Hashed before the transaction opens: a derivation deliberately costing a
  // tenth of a second has no business holding a pooled connection open.
  const pinHash = await hashSecret(pin);

  await prisma.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const account = await tx.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });
    if (!account) throw notFound("settings.account");
    if (!account.isActive) {
      throw invalidInput("auth.accountDisabled", "The account closed during the request");
    }
    await tx.user.update({ where: { id: userId }, data: { pinHash } });
    await tx.trustedDevice.create({
      data: {
        tokenHash: digestOpaqueToken(token),
        userId,
        label: deviceLabel,
        mfaSatisfiedAt: now,
      },
    });
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "PIN_SET",
      entityType: "User",
      entityId: userId,
      // The code itself and its digest stay out, and the browser's label with
      // them: the label is a User-Agent string, and the trail cannot be edited,
      // so anything written here outlives every later rotation — and outlives
      // the erasure that can still reach `trusted_devices`.
      after: { hasPin: true, hadDeviceLabel: deviceLabel !== null },
    });
  });

  return { deviceToken: token };
}

/** Removes one's own code and every device that relied on it. */
export async function clearPin(actor: Actor): Promise<void> {
  const userId = actor.id;
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id: userId }, select: { pinHash: true } });
    if (!before) return;
    await tx.user.update({ where: { id: userId }, data: { pinHash: null } });
    const { count } = await tx.trustedDevice.deleteMany({ where: { userId } });
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "PIN_CLEARED",
      entityType: "User",
      entityId: userId,
      before: { hasPin: before.pinHash !== null },
      after: { hasPin: false, devicesForgotten: count },
    });
  });
}

/**
 * Sends one browser back to the password.
 *
 * Called from the settings screen, from the unlock screen, and by the throttle
 * when a code has been guessed at too often. The actor is the signed-in person
 * on the settings screen and `null` on the other two — nobody has signed in on
 * the unlock screen, and nobody chose the throttle's — but each still concerns
 * an account, and "this browser was distrusted after eight wrong codes" is
 * exactly what a trail is for. The browser holding the marker is what may
 * forget it, whoever is holding the browser.
 */
export async function forgetDevice(token: string, actor: Actor | null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const device = await tx.trustedDevice.findUnique({
      where: { tokenHash: digestOpaqueToken(token) },
      select: { tokenHash: true, userId: true, label: true, createdAt: true },
    });
    if (!device) return;
    // A burst of wrong codes can reach this from several requests at once. The
    // one whose delete takes the row writes the event; the others find it gone.
    const { count } = await tx.trustedDevice.deleteMany({ where: { tokenHash: device.tokenHash } });
    if (count === 0) return;
    await recordAuditEvent(tx, {
      actorId: actor?.id ?? null,
      action: "DEVICE_FORGOTTEN",
      entityType: "User",
      entityId: device.userId,
      // Only that there was a label, never the label: it is a User-Agent
      // string, and nothing can take it back out of this trail afterwards.
      before: { hadDeviceLabel: device.label !== null, trustedAt: device.createdAt.toISOString() },
    });
  });
}

/**
 * Forgets one of the holder's trusted devices by its public id.
 *
 * Another account's id is a no-op: the row is scoped to the actor, like
 * revoking a session.
 */
export async function forgetTrustedDeviceById(actor: Actor, deviceId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const device = await tx.trustedDevice.findFirst({
      where: { id: deviceId, userId: actor.id },
      select: { tokenHash: true, userId: true, label: true, createdAt: true },
    });
    if (!device) return;
    const { count } = await tx.trustedDevice.deleteMany({
      where: { tokenHash: device.tokenHash, userId: actor.id },
    });
    if (count === 0) return;
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "DEVICE_FORGOTTEN",
      entityType: "User",
      entityId: device.userId,
      before: { hadDeviceLabel: device.label !== null, trustedAt: device.createdAt.toISOString() },
    });
  });
}

/**
 * Records that a second factor just vouched for this browser.
 *
 * Called after MFA assert (sign-in or unlock). A missing marker is ignored —
 * password sign-in with no unlock code is fine.
 */
export async function touchTrustedDeviceMfa(
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<void> {
  if (!token) return;
  await prisma.trustedDevice.updateMany({
    where: { tokenHash: digestOpaqueToken(token) },
    data: { mfaSatisfiedAt: now, lastUsedAt: now },
  });
}

export interface TrustedDeviceSummary {
  readonly id: string;
  readonly label: string | null;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
  readonly isThisDevice: boolean;
}

/** One's own trusted browsers, saying which one is asking. */
export async function listTrustedDevices(
  actor: Actor,
  currentToken?: string | null,
): Promise<TrustedDeviceSummary[]> {
  const current = currentToken ? digestOpaqueToken(currentToken) : null;
  const devices = await prisma.trustedDevice.findMany({
    where: { userId: actor.id },
    select: { id: true, tokenHash: true, label: true, createdAt: true, lastUsedAt: true },
    orderBy: { lastUsedAt: "desc" },
  });
  return devices.map((device) => ({
    id: device.id,
    label: device.label,
    createdAt: device.createdAt,
    lastUsedAt: device.lastUsedAt,
    isThisDevice: device.tokenHash === current,
  }));
}
