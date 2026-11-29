/**
 * Asserting a TOTP code to finish sign-in.
 */

import { prisma } from "@mtm/database";
import { conflict } from "@mtm/domain/errors";
import { accountThrottleIdentity, verifyTotpCode } from "@mtm/platform/security";
import { refused, type CredentialCheck } from "./credential-check";
import { completeMfaAssertion, recordMfaFailure, releaseReservationQuietly } from "./mfa-helpers";
import { reserveSignInAttempt } from "./sign-in-limit";
import { resolveMfaPending } from "./webauthn";

export async function finishTotpAuthentication(
  pendingToken: string,
  code: string,
  clientAddress: string | null = null,
  now: Date = new Date(),
): Promise<
  CredentialCheck<{
    readonly userId: string;
    readonly passwordHash: string;
    readonly locale: string;
  }>
> {
  const pending = await resolveMfaPending(pendingToken, now);
  const identity = accountThrottleIdentity(pending.userId);
  const reservation = await reserveSignInAttempt(identity, clientAddress);
  if (!reservation.allowed) {
    return refused("auth.tooManyAttempts", {
      params: { minutes: reservation.retryAfterMinutes },
    });
  }

  const credential = await prisma.totpCredential.findUnique({
    where: { userId: pending.userId },
    select: { id: true, secret: true, verifiedAt: true, lastStep: true },
  });
  if (!credential?.verifiedAt) {
    await releaseReservationQuietly(reservation);
    throw conflict("auth.mfa.required", "A second factor is required");
  }

  const check = verifyTotpCode(Buffer.from(credential.secret), code, {
    now,
    lastStep: credential.lastStep,
  });
  if (!check.ok) {
    await recordMfaFailure(pending.userId);
    return refused("auth.invalidCredentials");
  }

  return completeMfaAssertion(pending, identity, reservation, async (tx) => {
    await tx.totpCredential.update({
      where: { id: credential.id },
      data: { lastStep: check.step, lastUsedAt: now },
    });
  });
}
