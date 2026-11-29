/**
 * Shared WebAuthn assertion: options and verify for a known userId.
 *
 * Sign-in wraps this with an MFA-pending cookie and the sign-in throttle;
 * step-up wraps it with an open session and stamps reauth.
 */

import { prisma } from "@mtm/database";
import { conflict } from "@mtm/domain/errors";
import { stampHolder } from "./holder";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type VerifiedAuthenticationResponse,
} from "@simplewebauthn/server";
import { recordMfaFailure } from "./mfa-helpers";
import { parseTransports, storeChallenge, takeChallenge, webAuthnRpFromAppUrl } from "./webauthn";

type PublicKeyCredentialRequestOptionsJSON = Awaited<
  ReturnType<typeof generateAuthenticationOptions>
>;

export async function beginPasskeyAssertion(
  userId: string,
  now: Date = new Date(),
): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  stampHolder(userId);
  const rp = webAuthnRpFromAppUrl();
  const credentials = await prisma.webAuthnCredential.findMany({
    where: { userId },
    select: { credentialId: true, transports: true },
  });
  if (credentials.length === 0) {
    throw conflict("auth.mfa.required", "A second factor is required");
  }

  const options = await generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: credentials.map((credential) => {
      const transports = parseTransports(credential.transports);
      return transports
        ? { id: credential.credentialId, transports }
        : { id: credential.credentialId };
    }),
    userVerification: "preferred",
  });
  const challengeId = await storeChallenge(userId, "authentication", options.challenge, now);
  return { challengeId, options };
}

export type PasskeyAssertion =
  | { readonly ok: true; readonly credentialId: string; readonly newCounter: number }
  | { readonly ok: false };

export async function verifyPasskeyAssertion(
  userId: string,
  challengeId: string,
  response: AuthenticationResponseJSON,
  now: Date = new Date(),
): Promise<PasskeyAssertion> {
  stampHolder(userId);
  const rp = webAuthnRpFromAppUrl();
  let expectedChallenge: string;
  try {
    expectedChallenge = await takeChallenge(challengeId, userId, "authentication", now);
  } catch {
    return { ok: false };
  }

  const credential = await prisma.webAuthnCredential.findUnique({
    where: { credentialId: response.id },
    select: {
      id: true,
      userId: true,
      publicKey: true,
      counter: true,
      transports: true,
    },
  });
  if (!credential || credential.userId !== userId) {
    await recordMfaFailure(userId);
    return { ok: false };
  }

  let verification: VerifiedAuthenticationResponse;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: [...rp.expectedOrigins],
      expectedRPID: rp.rpID,
      credential: (() => {
        const transports = parseTransports(credential.transports);
        const base = {
          id: response.id,
          publicKey: Buffer.from(credential.publicKey, "base64url"),
          counter: Number(credential.counter),
        };
        return transports ? { ...base, transports } : base;
      })(),
      requireUserVerification: false,
    });
  } catch {
    await recordMfaFailure(userId);
    return { ok: false };
  }

  if (!verification.verified) {
    await recordMfaFailure(userId);
    return { ok: false };
  }

  return {
    ok: true,
    credentialId: credential.id,
    newCounter: verification.authenticationInfo.newCounter,
  };
}
