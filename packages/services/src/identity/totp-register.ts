/**
 * Binding a TOTP authenticator to an account.
 *
 * Begin writes an unverified secret; finish checks a code and marks it
 * verified. Only one verified TOTP per account — remove it before adding
 * another.
 */

import { prisma } from "@mtm/database";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import {
  encodeTotpSecretBase32,
  generateTotpSecret,
  totpAuthUri,
  verifyTotpCode,
} from "@mtm/platform/security";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import { stampHolder } from "./holder";

const ISSUER = "MyTaxiManager";

export interface TotpEnrollmentBegun {
  readonly secretBase32: string;
  readonly otpauthUri: string;
}

/** Starts enrollment: replaces any unfinished row; refuses a verified one. */
export async function beginTotpEnrollment(
  actor: Actor,
  now: Date = new Date(),
): Promise<TotpEnrollmentBegun> {
  stampHolder(actor.id);
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: {
      id: true,
      username: true,
      email: true,
      name: true,
      isActive: true,
      totpCredential: { select: { id: true, verifiedAt: true } },
    },
  });
  if (!user?.isActive) throw notFound("settings.account");
  if (user.totpCredential?.verifiedAt) {
    throw conflict("auth.totp.exists", "This account already has an authenticator app");
  }

  const secret = generateTotpSecret();
  const accountName = user.username ?? user.email ?? user.name;
  const otpauthUri = totpAuthUri(secret, { accountName, issuer: ISSUER });

  const secretBytes = Uint8Array.from(secret);
  await prisma.totpCredential.upsert({
    where: { userId: actor.id },
    create: {
      userId: actor.id,
      secret: secretBytes,
      verifiedAt: null,
      lastStep: null,
    },
    update: {
      secret: secretBytes,
      verifiedAt: null,
      lastStep: null,
      lastUsedAt: now,
    },
  });

  return {
    secretBase32: encodeTotpSecretBase32(secret),
    otpauthUri,
  };
}

/** Confirms the authenticator with a live code; marks the secret verified. */
export async function finishTotpEnrollment(
  actor: Actor,
  code: string,
  now: Date = new Date(),
): Promise<{ id: string }> {
  stampHolder(actor.id);
  const row = await prisma.totpCredential.findUnique({
    where: { userId: actor.id },
    select: { id: true, secret: true, verifiedAt: true },
  });
  if (!row) throw invalidInput("auth.totp.notStarted", "Start enrollment before confirming");
  if (row.verifiedAt)
    throw conflict("auth.totp.exists", "This account already has an authenticator app");

  const secret = Buffer.from(row.secret);
  const check = verifyTotpCode(secret, code, { now });
  if (!check.ok) {
    throw invalidInput("auth.totp.invalidCode", "That code is not valid");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.totpCredential.update({
      where: { id: row.id },
      data: {
        verifiedAt: now,
        lastStep: check.step,
        lastUsedAt: now,
      },
      select: { id: true },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "TOTP_REGISTERED",
      entityType: "User",
      entityId: actor.id,
      after: { credentialId: next.id },
    });
    return next;
  });
  return updated;
}
