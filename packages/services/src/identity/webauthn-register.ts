/**
 * Binding a WebAuthn authenticator to an account.
 */

import { prisma } from "@mtm/database";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
  type VerifiedRegistrationResponse,
} from "@simplewebauthn/server";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import { stampHolder } from "./holder";
import { parseTransports, storeChallenge, takeChallenge, webAuthnRpFromAppUrl } from "./webauthn";

type PublicKeyCredentialCreationOptionsJSON = Awaited<
  ReturnType<typeof generateRegistrationOptions>
>;

export async function beginWebAuthnRegistration(
  actor: Actor,
  now: Date = new Date(),
): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  stampHolder(actor.id);
  const rp = webAuthnRpFromAppUrl();
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { id: true, username: true, email: true, name: true, isActive: true },
  });
  if (!user || !user.isActive) throw notFound("settings.account");

  const existing = await prisma.webAuthnCredential.findMany({
    where: { userId: actor.id },
    select: { credentialId: true, transports: true },
  });

  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: user.username ?? user.email ?? user.id,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((credential) => {
      const transports = parseTransports(credential.transports);
      return transports
        ? { id: credential.credentialId, transports }
        : { id: credential.credentialId };
    }),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  const challengeId = await storeChallenge(actor.id, "registration", options.challenge, now);
  return { challengeId, options };
}

export async function finishWebAuthnRegistration(
  actor: Actor,
  challengeId: string,
  response: RegistrationResponseJSON,
  label: string | null = null,
  now: Date = new Date(),
): Promise<{ id: string }> {
  stampHolder(actor.id);
  const rp = webAuthnRpFromAppUrl();
  const expectedChallenge = await takeChallenge(challengeId, actor.id, "registration", now);

  let verification: VerifiedRegistrationResponse;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: [...rp.expectedOrigins],
      expectedRPID: rp.rpID,
      requireUserVerification: false,
    });
  } catch {
    throw invalidInput("auth.mfa.registrationFailed", "The authenticator could not be registered");
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw invalidInput("auth.mfa.registrationFailed", "The authenticator could not be registered");
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const transports = response.response.transports?.join(",") ?? null;

  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.webAuthnCredential.create({
        data: {
          userId: actor.id,
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          counter: BigInt(credential.counter),
          transports,
          label: label?.trim() || credentialDeviceType || null,
        },
        select: { id: true },
      });
      await recordAuditEvent(tx, {
        actorId: actor.id,
        action: "WEBAUTHN_REGISTERED",
        entityType: "User",
        entityId: actor.id,
        after: {
          credentialId: row.id,
          backedUp: credentialBackedUp,
          deviceType: credentialDeviceType,
        },
      });
      return row;
    });
    return created;
  } catch (error) {
    if (isUniqueCredential(error)) {
      throw conflict("auth.mfa.credentialExists", "This authenticator is already registered");
    }
    throw error;
  }
}

function isUniqueCredential(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
