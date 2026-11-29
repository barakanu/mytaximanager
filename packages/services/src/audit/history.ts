import { type Prisma, enterFleet, prisma } from "@mtm/database";
import { type AuditAction, isFleetManager } from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { refuseUnauthorised } from "./authorization-denied";
import { documentOfEntity, liveDocumentOf } from "../documents/lineage";
import type { Actor } from "../shared/actor";
import { ACCESS_ACTIONS } from "./access";
import type { AuditEntityType } from "./columns";

/**
 * The human trail of what changed on one fiche.
 *
 * Money corrections share a `lineageId` across voided rows and their
 * successors; master-data UPDATEs use the entity id as the lineage. Reading
 * ordered by time answers "who changed what, and why".
 *
 * Every reader names who asks. The fleet's records and its books are open to
 * everyone signed in, as their pages are; an account's own trail — its
 * preferences, its sign-ins, the role and access its managers gave it — is
 * its holder's and this fleet's managers', and nobody else's, whatever page
 * asks. Users sit outside fleet RLS, so a manager of another fleet who only
 * holds the UUID is refused the same way a missing account is.
 */

/**
 * Refuses a reader who may not see this trail: an account's is read by its
 * holder and by a manager of a fleet that seats them; every other entity by
 * anyone signed in (under the active fleet's RLS).
 */
async function assertMayReadTrail(
  actor: Actor,
  entityType: AuditEntityType,
  id: string,
): Promise<void> {
  if (entityType !== "User" || actor.id === id) return;
  if (!isFleetManager(actor.role)) {
    await refuseUnauthorised(actor, "account-trail");
  }
  enterFleet(actor.fleetId);
  const seat = await prisma.membership.findFirst({
    where: { userId: id, fleetId: actor.fleetId },
    select: { id: true },
  });
  if (!seat) throw notFound("settings.account");
}

export interface HistoryActor {
  readonly id: string;
  readonly name: string;
}

export interface HistoryEvent {
  readonly id: string;
  readonly occurredAt: Date;
  readonly action: AuditAction;
  readonly entityType: AuditEntityType;
  readonly entityId: string;
  readonly reason: string | null;
  readonly lineageId: string | null;
  readonly before: Prisma.JsonValue | null;
  readonly after: Prisma.JsonValue | null;
  readonly actor: HistoryActor | null;
}

/**
 * The live document of a money lineage, when one still stands.
 *
 * A voided id in a bookmark or after a correction should open the successor
 * the manager is still looking at, not the cancelled row. Pure voids — no
 * successor — leave this null so the voided page stays readable.
 */
export async function liveDocumentId(
  entityType: AuditEntityType,
  lineageId: string,
  actor: Actor,
): Promise<string | null> {
  await assertMayReadTrail(actor, entityType, lineageId);
  const document = documentOfEntity(entityType);
  return document ? liveDocumentOf(prisma, document, lineageId) : null;
}

/**
 * The last `limit` changes of one fiche, oldest first.
 *
 * A trail only grows — a fiche corrected every week for years — so the reader
 * says how much of it a page shows, and the most recent changes are the ones
 * kept. Opening the fiche, and the other acts that are not changes, stay in
 * the activity journal: this panel answers what changed.
 */
export async function listEntityHistory(
  entityType: AuditEntityType,
  lineageOrEntityId: string,
  actor: Actor,
  limit: number,
): Promise<HistoryEvent[]> {
  await assertMayReadTrail(actor, entityType, lineageOrEntityId);
  const newestFirst = await prisma.auditEvent.findMany({
    where: {
      entityType,
      action: { notIn: [...ACCESS_ACTIONS] },
      OR: [{ lineageId: lineageOrEntityId }, { entityId: lineageOrEntityId, lineageId: null }],
    },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      occurredAt: true,
      action: true,
      entityType: true,
      entityId: true,
      reason: true,
      lineageId: true,
      before: true,
      after: true,
      actor: { select: { id: true, name: true } },
    },
  });
  return newestFirst.reverse().map((row) => ({
    id: row.id,
    occurredAt: row.occurredAt,
    action: row.action as AuditAction,
    entityType: row.entityType as AuditEntityType,
    entityId: row.entityId,
    reason: row.reason,
    lineageId: row.lineageId,
    before: row.before,
    after: row.after,
    actor: row.actor,
  }));
}
