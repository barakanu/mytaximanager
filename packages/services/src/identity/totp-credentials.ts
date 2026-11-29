/**
 * Listing and removing the account's TOTP authenticator.
 *
 * Enrollment lives in `totp-register.ts`. Removing the only second factor is
 * refused while this account must hold one. A password reset or break-glass
 * purge clears it so a temporary password cannot leave an attacker's app bound.
 */

import { prisma, type Prisma } from "@mtm/database";
import { conflict, notFound } from "@mtm/domain/errors";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import { stampHolder } from "./holder";
import { accountRequiresSecondFactor } from "./webauthn";

export interface TotpCredentialView {
  readonly id: string;
  readonly label: string | null;
  readonly verifiedAt: Date;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

/** The verified TOTP on the signed-in account, or null. */
export async function getTotpCredential(actor: Actor): Promise<TotpCredentialView | null> {
  stampHolder(actor.id);
  const row = await prisma.totpCredential.findFirst({
    where: { userId: actor.id, verifiedAt: { not: null } },
    select: { id: true, label: true, verifiedAt: true, createdAt: true, lastUsedAt: true },
  });
  if (!row?.verifiedAt) return null;
  return {
    id: row.id,
    label: row.label,
    verifiedAt: row.verifiedAt,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

/**
 * Removes the holder's TOTP after a step-up on the session.
 *
 * Refused when it is the last second factor and this account must hold one.
 * The web layer asks for the step-up (`requireRecentPassword`) before calling.
 */
export async function removeTotpCredential(actor: Actor): Promise<void> {
  stampHolder(actor.id);
  await prisma.$transaction(async (tx) => {
    const credential = await tx.totpCredential.findUnique({
      where: { userId: actor.id },
      select: { id: true, label: true, verifiedAt: true },
    });
    if (!credential?.verifiedAt) throw notFound("settings.totp");

    const passkeyCount = await tx.webAuthnCredential.count({ where: { userId: actor.id } });
    if (passkeyCount === 0 && (await accountRequiresSecondFactor(actor.id, tx))) {
      throw conflict(
        "auth.totpLastRequired",
        "This account requires a second factor, so the authenticator stays",
      );
    }

    await tx.totpCredential.delete({ where: { id: credential.id } });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "TOTP_REMOVED",
      entityType: "User",
      entityId: actor.id,
      before: { credentialId: credential.id, label: credential.label },
      after: { reason: "holder" },
    });
  });
}

/**
 * Deletes the TOTP credential for an account.
 *
 * Used by a manager reset, break-glass, and erasure. Returns 1 when one was
 * removed, else 0.
 */
export async function purgeTotpCredentials(
  tx: Prisma.TransactionClient,
  userId: string,
  options: {
    readonly actorId: string | null;
    readonly reason: "password-reset" | "erase" | "lost-device";
    readonly note?: string;
    readonly fleetId?: null | undefined;
  },
): Promise<number> {
  // The actor on this transaction is whoever reset or erased, not the holder.
  // RLS would hide the row; the definer deletes it and returns no secret.
  const [row] = await tx.$queryRaw<{ count: number }[]>`
    SELECT purge_totp_for_user(${userId}::uuid) AS count
  `;
  const count = row?.count ?? 0;
  if (count === 0) return 0;
  await recordAuditEvent(tx, {
    fleetId: options.fleetId,
    actorId: options.actorId,
    action: "TOTP_REMOVED",
    entityType: "User",
    entityId: userId,
    reason: options.note ?? null,
    after: { count, reason: options.reason },
  });
  return count;
}
