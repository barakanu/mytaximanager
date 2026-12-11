import { prisma, type Prisma } from "@mtm/database";
import type { AuditAction } from "@mtm/domain";
import type { Actor } from "../shared/actor";
import type { AuditEntityType } from "./columns";
import { recordAuditEvent, type AuditWrite } from "./events";
import { accessSubject } from "./subject";

/**
 * Acts that are not a change to a fiche: opening a screen, taking a file,
 * leaving, being refused at the door.
 *
 * They share the trail with the changes. A fiche's own history leaves them
 * out — that panel answers what changed — and the activity journal is where
 * they are read. A session's heartbeat is not one of them.
 */

export const ACCESS_ACTIONS = [
  "VIEW",
  "EXPORT",
  "SIGN_OUT",
  "SIGN_IN_FAILED",
  "UNLOCK_FAILED",
  "MFA_FAILED",
  "AUTHORIZATION_DENIED",
] as const satisfies readonly AuditAction[];

/**
 * A sign-in that named no account. Not an account's id, and not the text
 * that was typed: the trail must not become a list of addresses people tried.
 */
export const UNKNOWN_ACCOUNT = "00000000-0000-0000-0000-000000000000";

interface ExportSubject {
  readonly entityType: AuditEntityType;
  readonly entityId: string;
  readonly dataset?: string;
  readonly from?: string;
  readonly to?: string;
  readonly kind?: "user" | "driver";
}

/** One row, on its own: an act that changes nothing has no transaction to join. */
async function write(event: AuditWrite): Promise<void> {
  await recordAuditEvent(prisma, event);
}

/** The optional fields an export leaves on the row, only those that were named. */
function exportAfter(subject: ExportSubject): {
  dataset?: string;
  from?: string;
  to?: string;
  kind?: "user" | "driver";
} {
  const after: {
    dataset?: string;
    from?: string;
    to?: string;
    kind?: "user" | "driver";
  } = {};
  if (subject.dataset) after.dataset = subject.dataset;
  if (subject.from) after.from = subject.from;
  if (subject.to) after.to = subject.to;
  if (subject.kind) after.kind = subject.kind;
  return after;
}

/** One screen, opened. The path names the fiche when it has one. */
export async function recordPageView(actor: Actor, path: string): Promise<void> {
  const subject = accessSubject(path);
  await write({
    actorId: actor.id,
    actorRole: actor.role,
    action: "VIEW",
    entityType: subject.entityType,
    entityId: subject.entityId,
    after: { path },
  });
}

/** A file was asked for. Written before the first byte leaves. */
export async function recordExport(actor: Actor, subject: ExportSubject): Promise<void> {
  await write({
    actorId: actor.id,
    actorRole: actor.role,
    action: "EXPORT",
    entityType: subject.entityType,
    entityId: subject.entityId,
    after: exportAfter(subject),
  });
}

/**
 * A password was compared and did not open a session. The secret is not here.
 *
 * The account it named is the row's subject, not its actor: whoever typed the
 * password proved nothing, and a stranger's guess must not read as the
 * holder's act. No actor, so no role.
 */
export async function recordSignInFailure(input: {
  readonly account: { readonly id: string } | null;
  readonly result: "unknown" | "mismatch" | "disabled" | "temporary-expired";
}): Promise<void> {
  await write({
    actorId: null,
    action: "SIGN_IN_FAILED",
    entityType: "User",
    entityId: input.account?.id ?? UNKNOWN_ACCOUNT,
    after: { result: input.result },
  });
}

/**
 * An unlock code was compared and did not open a session: a wrong code, an
 * account whose code was cleared, or the right code on a closed account.
 * Whoever held the device typed it; the account is the subject, as on a
 * refused sign-in.
 */
export async function recordUnlockFailure(
  account: { readonly id: string },
  result: "mismatch" | "no-code" | "inactive",
): Promise<void> {
  await write({
    actorId: null,
    action: "UNLOCK_FAILED",
    entityType: "User",
    entityId: account.id,
    after: { result },
  });
}

/**
 * Clears the address and the device on every act this person performed, and
 * on every act no one signed for that names their account: a refused sign-in
 * or unlock, or a device of theirs forgotten from the unlock screen or by the
 * throttle, was written from a browser with no actor.
 *
 * The row stays: who, in which role, did what, when. Called inside the
 * erasure transaction, beside the same clearing of their connections.
 */
export async function scrubAuditOrigin(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<number> {
  const { count } = await tx.auditEvent.updateMany({
    where: {
      AND: [
        {
          OR: [{ actorId: userId }, { actorId: null, entityType: "User", entityId: userId }],
        },
        { OR: [{ ipAddress: { not: null } }, { userAgent: { not: null } }] },
      ],
    },
    data: { ipAddress: null, userAgent: null },
  });
  return count;
}
