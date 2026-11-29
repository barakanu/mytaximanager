/**
 * Shared pieces of second-factor assert (passkey or TOTP).
 */

import { prisma, type Prisma } from "@mtm/database";
import { recordAuditEvent } from "../audit/events";
import { refused, type CredentialCheck } from "./credential-check";
import { type AttemptReservation, releaseAttempt, settleSuccessfulSignIn } from "./sign-in-limit";

export async function recordMfaFailure(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await recordAuditEvent(tx, {
      actorId: userId,
      action: "MFA_FAILED",
      entityType: "User",
      entityId: userId,
    });
  });
}

export async function releaseReservationQuietly(reservation: AttemptReservation): Promise<void> {
  try {
    await releaseAttempt(reservation);
  } catch {
    // Best-effort: a challenge that never reached verify should not spend the window.
  }
}

type MfaSignedIn = {
  readonly userId: string;
  readonly passwordHash: string;
  readonly locale: string;
};

/**
 * After a factor asserts: confirm the password hash still matches, drop the
 * pending row (and any extra work in `finalize`), settle the throttle.
 */
export async function completeMfaAssertion(
  pending: {
    readonly userId: string;
    readonly expectedPasswordHash: string;
    readonly tokenHash: string;
  },
  identity: string,
  reservation: AttemptReservation,
  finalize: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<CredentialCheck<MfaSignedIn>> {
  const user = await prisma.user.findUnique({
    where: { id: pending.userId },
    select: { id: true, locale: true, isActive: true, passwordHash: true },
  });
  if (!user?.isActive || user.passwordHash !== pending.expectedPasswordHash) {
    return refused("auth.invalidCredentials");
  }

  await prisma.$transaction(async (tx) => {
    await finalize(tx);
    await tx.mfaPending.deleteMany({ where: { tokenHash: pending.tokenHash } });
  });
  await settleSuccessfulSignIn(identity, reservation);

  return {
    ok: true,
    userId: user.id,
    passwordHash: user.passwordHash,
    locale: user.locale,
  };
}
