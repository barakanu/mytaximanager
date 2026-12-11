import { type Prisma, prisma, runWithFleet } from "@mtm/database";
import { INVITATION_LIFETIME_DAYS, Role, isMemberOf } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { createOpaqueToken, digestOpaqueToken, hashSecret } from "@mtm/platform/security";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { type Actor, assertFleetManager } from "../shared/actor";
import { setActor, setFleet } from "../shared/fleet-context";
import { fleetSettings } from "../shared/fleet-settings";
import { normalisedIdentifiers, rethrowIdentifierConflict } from "./accounts/lookup";
import { assertActiveManager } from "./authorization";
import { issueEmailVerification } from "./email-verification";
import { assertPasswordMayBeStored } from "./password-policy";

/**
 * A link a manager hands out — by message, by WhatsApp, in person — so a
 * partner or a second manager joins the fleet with the role it offers.
 *
 * The person who opens it chooses their own name, identifier and password;
 * nobody hands a password over. Someone who already has an account joins
 * with it. The link works once, for `INVITATION_LIFETIME_DAYS`, unless the
 * manager revokes it; only its digest is stored, and what became of it stays
 * on the row and on the trail.
 *
 * The temporary password a manager types (`createAccount`) stays, for the
 * person who will never open a link.
 */

const LIFETIME_MS = INVITATION_LIFETIME_DAYS * 86_400_000;

export interface InvitationIssued {
  readonly id: string;
  /** Shown once, inside the link. Only its digest is stored. */
  readonly token: string;
  readonly expiresAt: Date;
}

/** Opens a link offering `role` on the actor's fleet. */
export async function createInvitation(
  actor: Actor,
  role: string,
  now = new Date(),
): Promise<InvitationIssued> {
  if (!isMemberOf(Role, role)) throw invalidInput("errors.INVALID_INPUT", "Unknown role");
  await assertFleetManager(actor);
  const token = createOpaqueToken();
  const expiresAt = new Date(now.getTime() + LIFETIME_MS);
  const invitation = await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    const created = await tx.invitation.create({
      data: {
        fleetId: actor.fleetId,
        role,
        tokenHash: digestOpaqueToken(token),
        createdById: actor.id,
        expiresAt,
      },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "CREATE",
      entityType: "Invitation",
      entityId: created.id,
      lineageId: created.id,
      after: snapshotFor("Invitation", created),
    });
    return created;
  });
  return { id: invitation.id, token, expiresAt };
}

export interface PendingInvitation {
  readonly id: string;
  readonly role: Role;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly createdBy: string;
}

/** The links still open on the actor's fleet, newest first. */
export async function listPendingInvitations(
  actor: Actor,
  now = new Date(),
): Promise<PendingInvitation[]> {
  await assertActiveManager(prisma, actor);
  const rows = await prisma.invitation.findMany({
    where: {
      fleetId: actor.fleetId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      role: true,
      expiresAt: true,
      createdAt: true,
      createdBy: { select: { name: true } },
    },
  });
  return rows.map((row) => ({ ...row, createdBy: row.createdBy.name }));
}

/** Closes a link before anyone used it. */
export async function revokeInvitation(actor: Actor, invitationId: string, now = new Date()) {
  await assertActiveManager(prisma, actor);
  await prisma.$transaction(async (tx) => {
    const invitation = await tx.invitation.findFirst({
      where: { id: invitationId, fleetId: actor.fleetId },
    });
    if (!invitation) throw notFound("invitations.one");
    if (invitation.acceptedAt || invitation.revokedAt) return;
    const revoked = await tx.invitation.update({
      where: { id: invitationId },
      data: { revokedAt: now },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "UPDATE",
      entityType: "Invitation",
      entityId: invitationId,
      lineageId: invitationId,
      reason: systemReason("invitationRevoked"),
      before: snapshotFor("Invitation", invitation),
      after: snapshotFor("Invitation", revoked),
    });
  });
}

type InvitationState = "open" | "expired" | "used" | "revoked";

export interface InvitationView {
  readonly fleetName: string;
  readonly inviterName: string;
  readonly role: Role;
  readonly state: InvitationState;
}

interface InvitationRow {
  id: string;
  fleetId: string;
  role: Role;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  fleetName: string;
  inviterName: string;
}

async function invitationRow(token: string): Promise<InvitationRow | null> {
  const rows = await prisma.$queryRaw<InvitationRow[]>`
    SELECT * FROM invitation_by_token_hash(${digestOpaqueToken(token)})`;
  return rows[0] ?? null;
}

function stateOf(row: InvitationRow, now: Date): InvitationState {
  if (row.acceptedAt) return "used";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "open";
}

/** What a link offers, for the page that opens it. Null for a link nobody issued. */
export async function invitationForToken(
  token: string,
  now = new Date(),
): Promise<InvitationView | null> {
  const row = await invitationRow(token);
  if (!row) return null;
  return {
    fleetName: row.fleetName,
    inviterName: row.inviterName,
    role: row.role,
    state: stateOf(row, now),
  };
}

async function openInvitation(token: string, now: Date): Promise<InvitationRow> {
  const row = await invitationRow(token);
  if (!row || stateOf(row, now) !== "open") {
    throw conflict("invitations.linkInvalid", "This invitation no longer works");
  }
  return row;
}

/**
 * Seats `userId` on the fleet the link offers, inside that fleet's
 * transaction, and marks the link used. A seat they left is given back with
 * the role offered; a seat they already hold is left as it is.
 */
async function seat(
  row: InvitationRow,
  now: Date,
  whom: (tx: Prisma.TransactionClient) => Promise<string>,
): Promise<string> {
  return runWithFleet(row.fleetId, () =>
    prisma.$transaction(async (tx) => {
      await setFleet(tx, row.fleetId);
      const userId = await whom(tx);
      await setActor(tx, userId);
      const { count } = await tx.invitation.updateMany({
        where: { id: row.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now, acceptedById: userId },
      });
      if (count === 0)
        throw conflict("invitations.linkInvalid", "This invitation was already used");
      const existing = await tx.membership.findUnique({
        where: { fleetId_userId: { fleetId: row.fleetId, userId } },
        select: { id: true, isActive: true },
      });
      if (!existing) {
        await tx.membership.create({ data: { fleetId: row.fleetId, userId, role: row.role } });
      } else if (!existing.isActive) {
        await tx.membership.update({
          where: { id: existing.id },
          data: { isActive: true, role: row.role },
        });
      }
      await recordAuditEvent(tx, {
        fleetId: row.fleetId,
        actorId: userId,
        action: "UPDATE",
        entityType: "Invitation",
        entityId: row.id,
        lineageId: row.id,
        reason: systemReason("invitationAccepted"),
        after: { acceptedById: userId, role: row.role, joined: !existing?.isActive },
      });
      return userId;
    }),
  );
}

/** Joins with the account already signed in. Returns the fleet to open. */
export async function acceptInvitation(
  token: string,
  userId: string,
  now = new Date(),
): Promise<{ readonly fleetId: string }> {
  const row = await openInvitation(token, now);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, erasedAt: true },
  });
  if (!user?.isActive || user.erasedAt)
    throw conflict("invitations.linkInvalid", "Inactive account");
  await seat(row, now, async () => userId);
  return { fleetId: row.fleetId };
}

export interface InvitedAccount {
  readonly name: string;
  readonly username?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly password: string;
  readonly locale?: string;
}

/** Opens an account of the invitee's own and seats it. Returns who and where. */
export async function acceptInvitationWithNewAccount(
  token: string,
  account: InvitedAccount,
  now = new Date(),
): Promise<{ readonly userId: string; readonly fleetId: string }> {
  const row = await openInvitation(token, now);
  const name = account.name.trim();
  if (!name) throw invalidInput("common.requiredField", "A name is required", { field: "name" });
  const { username, email } = normalisedIdentifiers(account);
  await assertPasswordMayBeStored(account.password, [username, email]);
  const passwordHash = await hashSecret(account.password);
  const locale =
    account.locale ??
    (await runWithFleet(row.fleetId, () => fleetSettings({ fleetId: row.fleetId }))).defaultLocale;
  try {
    // The account and its seat in one transaction: a link used meanwhile
    // leaves no account behind with nowhere to sign in to.
    const userId = await seat(row, now, async (tx) => {
      const created = await tx.user.create({
        data: { name: name.slice(0, 120), username, email, passwordHash, locale },
        select: { id: true },
      });
      return created.id;
    });
    if (email) {
      await issueEmailVerification({
        id: userId,
        email,
        locale,
        name: name.slice(0, 120),
      });
    }
    return { userId, fleetId: row.fleetId };
  } catch (error) {
    rethrowIdentifierConflict(error);
  }
}
