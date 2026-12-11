import { prisma } from "@mtm/database";
import { type Role, isFleetManager } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { AccountInput } from "@mtm/domain/validation";
import { hashSecret, temporaryPasswordExpiry } from "@mtm/platform/security";
import { refuseUnauthorised } from "../../audit/authorization-denied";
import { recordAuditEvent, snapshotFor } from "../../audit/events";
import { assertFleetMayWrite, type Actor } from "../../shared/actor";
import { fleetSettings } from "../../shared/fleet-settings";
import { issueEmailVerification } from "../email-verification";
import { assertActiveManager } from "../authorization";
import { assertPasswordMayBeStored } from "../password-policy";
import { closeAccountChannels } from "../close-channels";
import {
  accountErased,
  lockAccount,
  lockFleetManagers,
  normalisedIdentifiers,
  rethrowIdentifierConflict,
} from "./lookup";

export { updateAccountProfile } from "./profile";

export { eraseAccountPersonalData } from "./erase";

/**
 * An account's life: opened, corrected, withdrawn, given back, erased.
 *
 * Each of these reaches someone else's account, so each is a fleet manager's
 * act, refused to anyone else here (`assertActiveManager`) and not only on the
 * screen. What is opened against an account — its sessions and the devices
 * they run on — is `sessions.ts`, and the unlock code is `pin.ts`; but
 * withdrawing access reaches them from here: deactivating and erasing delete
 * the account's sessions, devices and push endpoints in their own transaction,
 * because an account someone has been locked out of must not stay reachable
 * from a browser already holding a cookie.
 */

/**
 * Opens an account.
 *
 * A fleet that takes on a partner had, until now, no way to give them a login
 * short of writing SQL against its own books. The password is set by whoever
 * creates the account and handed over; there is no invitation by mail, because
 * an operation where not everyone has an email address cannot depend on one.
 *
 * That password is somebody else's choice, so it is a temporary one: the first
 * sign-in reaches the change-password screen and nothing else, and it stops
 * working after `TEMPORARY_PASSWORD_LIFETIME_MS`, exactly as a reset's does.
 * Identifiers are stored lowercase, the form sign-in matches them in.
 *
 * The account reads the language the caller names, or the fleet's default
 * language (`FleetSettings.defaultLocale`): the schema no longer picks one.
 */
export async function createAccount(
  input: Omit<AccountInput, "locale"> & { readonly locale?: string },
  actor: Actor,
): Promise<{ id: string }> {
  // Checked before hashing, so an account without the right cannot make the
  // server spend a derivation; checked again inside, against a demotion racing
  // this request.
  await assertActiveManager(prisma, actor);
  await assertFleetMayWrite(actor);
  await assertPasswordMayBeStored(input.password, [input.username, input.email]);
  // Derived before the transaction opens. Hashing is deliberately expensive,
  // and a transaction held open for the length of it is a pooled connection
  // and a set of row locks nobody else can have while a CPU works.
  const passwordHash = await hashSecret(input.password);
  const { username, email } = normalisedIdentifiers(input);
  const fleetId = actor.fleetId;
  if (!fleetId) await refuseUnauthorised(actor, "fleet-bound");
  const locale = input.locale ?? (await fleetSettings({ fleetId })).defaultLocale;

  try {
    const created = await prisma.$transaction(async (tx) => {
      await assertActiveManager(tx, actor);
      await assertFleetMayWrite(actor);
      const user = await tx.user.create({
        data: {
          name: input.name,
          username,
          email,
          passwordHash,
          locale,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: temporaryPasswordExpiry(),
          memberships: {
            create: { fleetId, role: input.role },
          },
        },
        select: { id: true, name: true, username: true, email: true, locale: true },
      });
      await recordAuditEvent(tx, {
        actorId: actor.id,
        action: "CREATE",
        entityType: "User",
        entityId: user.id,
        // Identifiers stay out of the trail: an append-only audit that keeps
        // email and username forever would undo later erasure.
        after: snapshotFor("User", {
          role: input.role,
          locale: user.locale,
          isActive: true,
          mustChangePassword: true,
        }),
      });
      return { id: user.id };
    });
    if (email) {
      await issueEmailVerification({ id: created.id, email, locale, name: input.name });
    }
    return created;
  } catch (error) {
    // A handle and an address are both unique. Which one collided is worth
    // saying: the person filling the form is the manager, not a stranger
    // probing for accounts.
    rethrowIdentifierConflict(error);
  }
}

/**
 * Gives an account back its access.
 *
 * Deactivation was deliberately one-way until now, which left a partner who had
 * stepped away for a season with no way back short of SQL. It stays an explicit
 * act, and it does not restore any session or device marker: those were closed
 * when access was withdrawn and are not what is being restored.
 */
export async function reactivateAccount(userId: string, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    await lockAccount(tx, userId);
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        erasedAt: true,
        memberships: {
          where: { fleetId: actor.fleetId },
          select: { id: true, isActive: true },
          take: 1,
        },
      },
    });
    if (!user) throw notFound("settings.account");
    if (user.erasedAt) throw accountErased();
    const membership = user.memberships[0];
    if (!membership) throw notFound("settings.account");
    await tx.user.update({ where: { id: userId }, data: { isActive: true } });
    await tx.membership.update({
      where: { id: membership.id },
      data: { isActive: true },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "REACTIVATE",
      entityType: "User",
      entityId: userId,
      before: snapshotFor("User", { isActive: user.isActive }),
      after: snapshotFor("User", { isActive: true }),
    });
  });
}

/**
 * Withdraws this fleet's seat without deleting the account.
 *
 * Contributions stay attributed. Sessions opened on this fleet are closed.
 * When no other fleet still seats them, the account itself is deactivated and
 * every device and push endpoint is closed too. Identifiers stay until
 * `eraseAccountPersonalData` — seasonal partners come back.
 */
export async function deactivateAccount(userId: string, actor: Actor): Promise<void> {
  // One's own access is not withdrawn from the inside: a manager who wants out
  // asks another, and the last one cannot leave at all.
  if (userId === actor.id) await refuseUnauthorised(actor, "self-deactivate");
  await prisma.$transaction(async (tx) => {
    // The managers first: two of them withdrawing each other at once must not
    // both pass a count of two. The actor is read after, under that lock, so
    // one withdrawn a moment ago acts for nobody.
    const managers = await lockFleetManagers(tx, actor.fleetId);
    await assertActiveManager(tx, actor);
    await lockAccount(tx, userId);

    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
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
    if (user.erasedAt) return;
    const membership = user.memberships[0];
    if (!membership) throw notFound("settings.account");

    if (user.isActive && membership.isActive && isFleetManager(membership.role) && managers <= 1) {
      throw conflict("settings.lastManager", "The last active manager cannot be deactivated");
    }

    await tx.membership.update({
      where: { id: membership.id },
      data: { isActive: false },
    });
    // Other fleets are visible only as that person. The GUC is local to this
    // transaction and put back before the trail is written, so the event stays
    // the manager's.
    await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    const otherSeats = await tx.membership.count({
      where: { userId, isActive: true, fleetId: { not: actor.fleetId } },
    });
    await tx.$executeRaw`SELECT set_config('app.user_id', ${actor.id}, true)`;
    const stillSignsIn = otherSeats > 0;
    if (!stillSignsIn) {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
      await closeAccountChannels(tx, userId);
    } else {
      await tx.session.deleteMany({ where: { userId, fleetId: actor.fleetId } });
    }
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "DEACTIVATE",
      entityType: "User",
      entityId: userId,
      before: snapshotFor("User", { isActive: user.isActive, role: membership.role }),
      after: snapshotFor("User", { isActive: stillSignsIn, role: membership.role }),
    });
  });
}

/**
 * Seats someone who already has an account on this fleet.
 *
 * Their password is left alone. A seat that was withdrawn is opened again.
 * An erased account is not revived: the manager opens a new one.
 */
export async function grantMembership(
  input: { readonly identifier: string; readonly role: Role },
  actor: Actor,
): Promise<{ id: string }> {
  await assertActiveManager(prisma, actor);
  await assertFleetMayWrite(actor);
  const fleetId = actor.fleetId;
  if (!fleetId) await refuseUnauthorised(actor, "fleet-bound");
  const identifier = input.identifier.trim().toLowerCase();
  if (!identifier) {
    throw invalidInput(
      "validation.identifierRequired",
      "An account needs a username or an email address",
    );
  }

  return prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    await assertFleetMayWrite(actor);
    const user = await tx.user.findFirst({
      where: { OR: [{ username: identifier }, { email: identifier }] },
      select: {
        id: true,
        isActive: true,
        erasedAt: true,
        memberships: {
          where: { fleetId },
          select: { id: true, isActive: true },
          take: 1,
        },
      },
    });
    if (!user) {
      throw conflict("settings.accountNotFound", "No account uses that identifier");
    }
    if (user.erasedAt) throw accountErased();
    const existing = user.memberships[0];
    if (existing?.isActive) {
      throw conflict("settings.alreadyMember", "That account already belongs to this fleet");
    }
    if (!user.isActive) {
      await tx.user.update({ where: { id: user.id }, data: { isActive: true } });
    }
    if (existing) {
      await tx.membership.update({
        where: { id: existing.id },
        data: { isActive: true, role: input.role },
      });
    } else {
      await tx.membership.create({
        data: { fleetId, userId: user.id, role: input.role },
      });
    }
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: existing ? "REACTIVATE" : "CREATE",
      entityType: "User",
      entityId: user.id,
      before: snapshotFor("User", { isActive: user.isActive }),
      after: snapshotFor("User", { isActive: true }),
    });
    return { id: user.id };
  });
}
