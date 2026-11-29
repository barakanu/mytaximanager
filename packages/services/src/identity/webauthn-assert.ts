/**
 * Asserting a WebAuthn authenticator to finish sign-in.
 */

import { accountThrottleIdentity } from "@mtm/platform/security";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { refused, type CredentialCheck } from "./credential-check";
import { completeMfaAssertion, releaseReservationQuietly } from "./mfa-helpers";
import { reserveSignInAttempt } from "./sign-in-limit";
import { beginPasskeyAssertion, verifyPasskeyAssertion } from "./webauthn-assert-core";
import { resolveMfaPending } from "./webauthn";

export async function beginWebAuthnAuthentication(
  pendingToken: string,
  now: Date = new Date(),
): Promise<{
  challengeId: string;
  options: Awaited<ReturnType<typeof beginPasskeyAssertion>>["options"];
}> {
  const pending = await resolveMfaPending(pendingToken, now);
  return beginPasskeyAssertion(pending.userId, now);
}

export async function finishWebAuthnAuthentication(
  pendingToken: string,
  challengeId: string,
  response: AuthenticationResponseJSON,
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

  const verified = await verifyPasskeyAssertion(pending.userId, challengeId, response, now);
  if (!verified.ok) {
    await releaseReservationQuietly(reservation);
    return refused("auth.invalidCredentials");
  }

  return completeMfaAssertion(pending, identity, reservation, async (tx) => {
    await tx.webAuthnCredential.update({
      where: { id: verified.credentialId },
      data: {
        counter: BigInt(verified.newCounter),
        lastUsedAt: now,
      },
    });
  });
}
