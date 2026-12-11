import { randomBytes } from "node:crypto";
import { prisma } from "@mtm/database";
import { conflict, notFound } from "@mtm/domain/errors";
import { hashSecret } from "@mtm/platform/security";
import { scrubAuditOrigin } from "../../audit/access";
import { recordAuditEvent, snapshotFor } from "../../audit/events";
import type { Actor } from "../../shared/actor";
import { assertActiveManager } from "../authorization";
import { scrubConnectionHistory } from "../connections";
import { purgeTotpCredentials } from "../totp-credentials";
import { purgeWebAuthnCredentials } from "../webauthn-credentials";
import { closeAccountChannels } from "../close-channels";
import { lockAccount, refuseSharedPerson } from "./lookup";

/**
 * Scrubs personal identifiers from a deactivated account.
 *
 * The row stays so contributions and author attributions remain reconcilable.
 * A placeholder username satisfies the CHECK that every account still has
 * something to sign in with, while the password hash is replaced with noise so
 * that handle cannot open a session. Whatever still names a browser the account
 * used — a session, a trusted device, a push endpoint, a passkey — goes with
 * the rest: deactivation already closed them, and erasure is the promise that
 * nothing personal is left, whatever was written since.
 */
export async function eraseAccountPersonalData(
  userId: string,
  actor: Actor,
  now: Date = new Date(),
): Promise<void> {
  // Checked before hashing, so an account without the right cannot make the
  // server spend a derivation; checked again inside.
  await assertActiveManager(prisma, actor);
  const placeholder = `erased.${userId.replaceAll("-", "").slice(0, 16)}`;
  // An unguessable password nobody holds, so the row can never be signed into
  // again. Derived outside the transaction, like every other hash here.
  const passwordHash = await hashSecret(randomBytes(32).toString("base64url"));

  await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    await lockAccount(tx, userId);
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        erasedAt: true,
        username: true,
        email: true,
        memberships: {
          where: { fleetId: actor.fleetId },
          select: { role: true },
          take: 1,
        },
      },
    });
    if (!user) throw notFound("settings.account");
    if (!user.memberships[0]) throw notFound("settings.account");
    if (user.erasedAt) return;
    await refuseSharedPerson(tx, userId, actor.fleetId, actor.id, "erasure");
    if (user.isActive) {
      throw conflict(
        "settings.eraseRequiresInactive",
        "Only a deactivated account can have its personal data erased",
      );
    }
    const role = user.memberships[0]?.role ?? "PARTNER";

    const erasedAt = now;
    await tx.emailVerification.deleteMany({ where: { userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        name: "",
        username: placeholder,
        email: null,
        emailVerifiedAt: null,
        passwordHash,
        pinHash: null,
        erasedAt,
      },
    });
    await tx.membership.updateMany({
      where: { userId, fleetId: actor.fleetId },
      data: { isActive: false },
    });
    await closeAccountChannels(tx, userId);
    const passkeysRemoved = await purgeWebAuthnCredentials(tx, userId, {
      actorId: actor.id,
      reason: "erase",
    });
    const totpRemoved = await purgeTotpCredentials(tx, userId, {
      actorId: actor.id,
      reason: "erase",
    });
    const connectionsScrubbed = await scrubConnectionHistory(tx, userId);
    await scrubAuditOrigin(tx, userId);
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "ANONYMIZE",
      entityType: "User",
      entityId: userId,
      before: snapshotFor("User", {
        role,
        username: user.username,
        email: user.email,
        erasedAt: null,
      }),
      after: {
        ...snapshotFor("User", { role, erasedAt }),
        connectionsScrubbed,
        passkeysRemoved,
        totpRemoved,
      },
    });
  });
}
