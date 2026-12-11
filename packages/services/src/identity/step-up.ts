/**
 * Step-up assertion while a session is already open.
 *
 * Sign-in MFA uses an MFA-pending cookie. Irreversible acts reuse the same
 * authenticators but stamp `sessions.reauthenticatedAt` instead of opening a
 * session.
 */

import { prisma } from "@mtm/database";
import { conflict } from "@mtm/domain/errors";
import { verifyTotpCode } from "@mtm/platform/security";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { Actor } from "../shared/actor";
import { refused, type CredentialCheck } from "./credential-check";
import { stampHolder } from "./holder";
import { recordMfaFailure } from "./mfa-helpers";
import { stampSessionReauth } from "./reauth";
import * as passkeyAssert from "./webauthn-assert-core";

/** Options for a passkey step-up on an open session. */
export async function beginWebAuthnStepUp(
  actor: Actor,
  now: Date = new Date(),
): Promise<{
  challengeId: string;
  options: Awaited<ReturnType<typeof passkeyAssert.beginPasskeyAssertion>>["options"];
}> {
  // Namespace call so a test can spy the shared module without fighting the
  // suite-wide SimpleWebAuthn mocks (`isolate: false`).
  return passkeyAssert.beginPasskeyAssertion(actor.id, now);
}

/** Verifies a passkey and opens the re-authentication window on this session. */
export async function finishWebAuthnStepUp(
  actor: Actor,
  sessionId: string,
  challengeId: string,
  response: AuthenticationResponseJSON,
  now: Date = new Date(),
): Promise<CredentialCheck<{ readonly until: Date }>> {
  const verified = await passkeyAssert.verifyPasskeyAssertion(actor.id, challengeId, response, now);
  if (!verified.ok) return refused("auth.invalidCredentials");

  await prisma.webAuthnCredential.update({
    where: { id: verified.credentialId },
    data: {
      counter: BigInt(verified.newCounter),
      lastUsedAt: now,
    },
  });
  return { ok: true, ...(await stampSessionReauth(actor, sessionId, now)) };
}

/** Verifies a TOTP code and opens the re-authentication window on this session. */
export async function finishTotpStepUp(
  actor: Actor,
  sessionId: string,
  code: string,
  now: Date = new Date(),
): Promise<CredentialCheck<{ readonly until: Date }>> {
  stampHolder(actor.id);
  const credential = await prisma.totpCredential.findUnique({
    where: { userId: actor.id },
    select: { id: true, secret: true, verifiedAt: true, lastStep: true },
  });
  if (!credential?.verifiedAt) {
    throw conflict("auth.mfa.required", "A second factor is required");
  }

  const check = verifyTotpCode(Buffer.from(credential.secret), code, {
    now,
    lastStep: credential.lastStep,
  });
  if (!check.ok) {
    await recordMfaFailure(actor.id);
    return refused("auth.invalidCredentials");
  }

  await prisma.totpCredential.update({
    where: { id: credential.id },
    data: { lastStep: check.step, lastUsedAt: now },
  });
  return { ok: true, ...(await stampSessionReauth(actor, sessionId, now)) };
}
