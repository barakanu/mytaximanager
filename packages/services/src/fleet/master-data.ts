import type { Prisma } from "@mtm/database";
import { type NotFoundSubject, notFound } from "@mtm/domain/errors";
import type { AuditEntityType } from "../audit/columns";
import { recordAuditEvent, snapshotFor } from "../audit/events";
import { lockRow } from "../shared/locks";

/**
 * How the fleet's records are written: the motorcycles, the drivers, who rides
 * what, the papers, the to-do list, the logbook, and what lasts from a day —
 * stand-downs, suspensions, terms and the working week.
 *
 * They are master data, updated in place, and `audit_events` is what keeps a
 * past state of them reconstructable. So every write goes one way: the row is
 * taken first, read, changed, and the change recorded beside it — its state
 * before and after, under the row's own id as its lineage — in the caller's
 * transaction. Two edits of one driver at once used to write two events whose
 * "before" was the same original, and the trail that exists to say what each
 * change replaced said something untrue about the second.
 *
 * A revert of one of those changes is the same write: each module's
 * `restoreX` puts a snapshot back through `updateMasterData`, behind the same
 * lock and the same checks its form meets, recorded as a REVERT.
 */

/** The fleet's tables, as the row lock names them. */
type Table =
  | "motorcycles"
  | "drivers"
  | "assignments"
  | "motorcycle_papers"
  | "driver_papers"
  | "tasks"
  | "log_entries"
  | "motorcycle_stand_downs"
  | "motorcycle_terms"
  | "driver_suspensions"
  | "working_weeks";

/** One kind of master data: where it is kept, and how the trail records a row of it. */
export interface MasterData<Row extends { readonly id: string }> {
  readonly table: Table;
  readonly entityType: AuditEntityType;
  /** What a missing row is called, for the refusal. */
  readonly missing: NotFoundSubject;
  find(tx: Prisma.TransactionClient, id: string): Promise<Row | null>;
}

/**
 * Records a new row, and its creation under its own id as the lineage of every
 * later change — with why, when a creation changes something already known: a
 * new week, a motorcycle's new terms. `actorId` is null for a row the
 * application writes on its own — a task the worker opens — and the trail
 * then names no actor.
 */
export async function createMasterData<Row extends { readonly id: string }>(
  tx: Prisma.TransactionClient,
  kind: MasterData<Row>,
  actorId: string | null,
  create: () => Promise<Row>,
  reason: string | null = null,
): Promise<Row> {
  const created = await create();
  await recordAuditEvent(tx, {
    actorId,
    action: "CREATE",
    entityType: kind.entityType,
    entityId: created.id,
    reason,
    lineageId: created.id,
    after: snapshotFor(kind.entityType, created),
  });
  return created;
}

export interface MasterDataChange {
  readonly actorId: string;
  /** Why: a person's words, or a system reason. `null` for a fact rather than a correction. */
  readonly reason: string | null;
  /** VOID: a period declared by mistake, cancelled with its author and why. */
  readonly action?: "UPDATE" | "ANONYMIZE" | "REVERT" | "VOID";
}

/**
 * Changes one row: locks it, reads it, lets `write` check and change it, and
 * records what it was and what it became.
 *
 * The trail keeps each row as `snapshotFor` decides, column by column, from
 * `AUDITED_COLUMNS` — the same rule every money correction's trail follows.
 *
 * `write` answers the row as written, or `null` when there is nothing to
 * change — a task already done, a driver already anonymised — and then nothing
 * is written or recorded. Answers the row as it now stands.
 */
export async function updateMasterData<Row extends { readonly id: string }>(
  tx: Prisma.TransactionClient,
  kind: MasterData<Row>,
  id: string,
  change: MasterDataChange,
  write: (before: Row) => Promise<Row | null>,
): Promise<Row> {
  await lockRow(tx, kind.table, id);
  const before = await kind.find(tx, id);
  if (!before) throw notFound(kind.missing);
  const after = await write(before);
  if (!after) return before;
  await recordAuditEvent(tx, {
    actorId: change.actorId,
    action: change.action ?? "UPDATE",
    entityType: kind.entityType,
    entityId: id,
    reason: change.reason,
    lineageId: id,
    before: snapshotFor(kind.entityType, before),
    after: snapshotFor(kind.entityType, after),
  });
  return after;
}
