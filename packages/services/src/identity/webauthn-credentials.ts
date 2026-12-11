/**
 * Listing and removing WebAuthn authenticators on one's own account.
 *
 * Registration lives in `webauthn-register.ts`. Removing the last credential
 * turns the account's second factor off, unless this account must hold one —
 * then the last key stays. The web layer asks for a step-up before calling
 * remove (`requireRecentPassword`); a stolen session alone must not drop a key.
 */

import { prisma, type Prisma } from "@mtm/database";
import { conflict, notFound } from "@mtm/domain/errors";
import { recordAuditEvent } from "../audit/events";
import type { Actor } from "../shared/actor";
import { stampHolder } from "./holder";
import { accountRequiresSecondFactor } from "./webauthn";

export interface WebAuthnCredentialView {
  readonly id: string;
  readonly label: string | null;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

/** Every passkey bound to the signed-in account, newest first. */
export async function listWebAuthnCredentials(
  actor: Actor,
): Promise<readonly WebAuthnCredentialView[]> {
  stampHolder(actor.id);
  return prisma.webAuthnCredential.findMany({
    where: { userId: actor.id },
    select: { id: true, label: true, createdAt: true, lastUsedAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/**
 * Removes one of the holder's passkeys after a step-up on the session.
 *
 * The last key may go when another second factor remains. When this account
 * must hold a second factor and no TOTP remains, the last key stays.
 */
export async function removeWebAuthnCredential(actor: Actor, credentialId: string): Promise<void> {
  stampHolder(actor.id);
  await prisma.$transaction(async (tx) => {
    const credential = await tx.webAuthnCredential.findUnique({
      where: { id: credentialId },
      select: { id: true, userId: true, label: true },
    });
    if (!credential || credential.userId !== actor.id) {
      throw notFound("settings.passkey");
    }

    const remaining = await tx.webAuthnCredential.count({ where: { userId: actor.id } });
    const hasTotp =
      (await tx.totpCredential.count({
        where: { userId: actor.id, verifiedAt: { not: null } },
      })) > 0;
    if (remaining <= 1 && !hasTotp && (await accountRequiresSecondFactor(actor.id, tx))) {
      throw conflict(
        "auth.passkeyLastRequired",
        "This account requires a second factor, so the last passkey stays",
      );
    }

    await tx.webAuthnCredential.delete({ where: { id: credential.id } });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "WEBAUTHN_REMOVED",
      entityType: "User",
      entityId: actor.id,
      before: { credentialId: credential.id, label: credential.label },
      after: { reason: "holder" },
    });
  });
}

/**
 * Deletes every WebAuthn credential (and ephemeral MFA rows) for an account.
 *
 * Used by a manager reset, break-glass, and erasure. Returns how many
 * credentials were removed. When any were, writes one `WEBAUTHN_REMOVED` so
 * the trail names the bulk clear; the caller's own audit row (PASSWORD_RESET,
 * ANONYMIZE) carries the count beside it.
 */
export async function purgeWebAuthnCredentials(
  tx: Prisma.TransactionClient,
  userId: string,
  options: {
    readonly actorId: string | null;
    readonly reason: "password-reset" | "erase" | "lost-device";
    /** Why, in the words of whoever did it, when a person typed it. */
    readonly note?: string;
    /** Null for the platform's own act; omitted, the fleet the request is in. */
    readonly fleetId?: null | undefined;
  },
): Promise<number> {
  // The actor here is the manager, the operator or the recovery flow, not the
  // holder. Challenges and the pending cookie go with the keys.
  const [row] = await tx.$queryRaw<{ count: number }[]>`
    SELECT purge_webauthn_for_user(${userId}::uuid) AS count
  `;
  const count = row?.count ?? 0;
  if (count === 0) return 0;
  await recordAuditEvent(tx, {
    fleetId: options.fleetId,
    actorId: options.actorId,
    action: "WEBAUTHN_REMOVED",
    entityType: "User",
    entityId: userId,
    reason: options.note ?? null,
    after: { count, reason: options.reason },
  });
  return count;
}
