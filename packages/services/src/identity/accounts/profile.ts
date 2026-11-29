import { prisma } from "@mtm/database";
import { type Role, isFleetManager } from "@mtm/domain";
import { conflict, notFound } from "@mtm/domain/errors";
import type { ProfileInput } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../../audit/events";
import type { Actor } from "../../shared/actor";
import { sendAddressProof } from "../email-verification";
import { assertActiveManager } from "../authorization";
import {
  accountErased,
  lockAccount,
  lockFleetManagers,
  normalisedIdentifiers,
  refuseSharedPerson,
  rethrowIdentifierConflict,
} from "./lookup";

/**
 * Corrects the name, the sign-in identifier, and — for a fleet manager — the role.
 * A manager may correct someone else's only when that person sits in no other
 * fleet; the role on this fleet stays the manager's either way. A new address
 * is unproved until its link is opened.
 */
export async function updateAccountProfile(
  userId: string,
  input: ProfileInput & { readonly role?: Role },
  actor: Actor,
): Promise<void> {
  const changeReason = requireChangeReason(input.reason);
  const { username, email } = normalisedIdentifiers(input);

  try {
    const sendProof = await prisma.$transaction(async (tx) => {
      const managers = await lockFleetManagers(tx, actor.fleetId);
      await lockAccount(tx, userId);
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          username: true,
          email: true,
          isActive: true,
          erasedAt: true,
          memberships: {
            where: { fleetId: actor.fleetId },
            select: { id: true, role: true, isActive: true },
            take: 1,
          },
        },
      });
      if (!user) throw notFound("settings.account");
      if (user.erasedAt) throw accountErased();
      const membership = user.memberships[0];
      if (!membership) throw notFound("settings.account");

      const nextRole = input.role ?? membership.role;
      const changingRole = nextRole !== membership.role;
      if (actor.id !== userId || changingRole) await assertActiveManager(tx, actor);

      const identityChanges =
        user.name !== input.name || user.username !== username || user.email !== email;
      if (identityChanges && actor.id !== userId) {
        await refuseSharedPerson(tx, userId, actor.fleetId, actor.id, "identity");
      }

      const demoting =
        changingRole &&
        user.isActive &&
        membership.isActive &&
        isFleetManager(membership.role) &&
        !isFleetManager(nextRole);
      if (demoting && managers <= 1) {
        throw conflict(
          "settings.lastManagerRole",
          "The last active manager cannot leave that role",
        );
      }

      if (
        user.name === input.name &&
        user.username === username &&
        user.email === email &&
        membership.role === nextRole
      ) {
        return false;
      }

      const emailChanged = user.email !== email;
      if (emailChanged) {
        await tx.emailVerification.deleteMany({ where: { userId } });
      }
      await tx.user.update({
        where: { id: userId },
        data: {
          name: input.name,
          username,
          email,
          ...(emailChanged ? { emailVerifiedAt: null } : {}),
        },
      });
      if (changingRole) {
        await tx.membership.update({
          where: { id: membership.id },
          data: { role: nextRole },
        });
      }
      await recordAuditEvent(tx, {
        actorId: actor.id,
        action: "UPDATE",
        entityType: "User",
        entityId: userId,
        reason: changeReason,
        lineageId: userId,
        before: snapshotFor("User", {
          role: membership.role,
          name: user.name,
          username: user.username,
          email: user.email,
        }),
        after: snapshotFor("User", { role: nextRole, name: input.name, username, email }),
      });
      return emailChanged && email !== null;
    });
    if (sendProof && email) await sendAddressProof(userId, email, input.name);
  } catch (error) {
    rethrowIdentifierConflict(error);
  }
}
