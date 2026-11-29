import { type Prisma, prisma } from "@mtm/database";
import { type AuditAction, todayIn } from "@mtm/domain";
import { conflict, notFound } from "@mtm/domain/errors";
import { restoreContribution } from "../documents/contributions";
import { isWriteOffSnapshot, restoreDebtWriteOff } from "../documents/advances";
import { restoreDebt, restoreDebtDetails } from "../documents/debts";
import { restoreRepayment } from "../documents/repayments";
import { restoreExpenseDetails } from "../documents/expense-details";
import { restoreExpense } from "../documents/expenses";
import { restoreCashCount } from "../documents/cash-counts";
import { restorePayout } from "../documents/payouts";
import { restoreRevenue } from "../documents/revenues";
import { restoreMotorcycleSale } from "../documents/sales";
import { type MoneyDocument, documentOfEntity } from "../documents/lineage";
import { restoreAssignment } from "../fleet/assignments";
import { restoreDriver } from "../fleet/drivers";
import { restoreLogEntry } from "../fleet/logbook";
import { restoreMotorcycle } from "../fleet/motorcycles";
import { restoreMotorcycleTerms } from "../fleet/motorcycle-terms";
import { restorePaper } from "../fleet/papers";
import { restoreDriverPaper } from "../fleet/driver-papers";
import { restoreStandDown } from "../fleet/stand-downs";
import { restoreSuspension } from "../fleet/suspensions";
import { restoreTask } from "../fleet/tasks";
import { restoreWorkingWeek } from "../fleet/working-weeks";
import { type Actor, assertFleetManager } from "../shared/actor";
import { restoreFleetSettings } from "../shared/fleet-settings";
import { derivedMutationId } from "../shared/mutation-ids";
import { operatingTerms, restoreOperatingTerms } from "../shared/terms";
import { type AuditEntityType } from "./columns";
import { requireChangeReason } from "./events";
import type { SnapshotRestore } from "./snapshot-values";

/**
 * Undoing one change: the entity written back as that change's audit event
 * found it (`before`), as a new change on the trail. History is never deleted.
 *
 * Every restore is its module's (`restoreX`), through the write body its own
 * forms use. A money document's voids the live record of the lineage and
 * writes a successor from the snapshot, judged by today's rules; the details
 * of an expense or a debt, the fleet's records, the operating terms and the settings are
 * written back in place, behind the row's lock, with the checks their forms
 * meet. This module only says which restore a change calls for. Credentials
 * and one-way acts are refused.
 */

/**
 * The changes a restore can go back from: an update, a void, a correction, a
 * revert. Everything else — a creation, a closing, a credential, a one-way act
 * like an anonymisation — leaves nothing to go back to, or must not be undone
 * from a trail. Named by what may be undone, so an action added later is not
 * undoable until someone says it is.
 */
const REVERTIBLE: ReadonlySet<AuditAction> = new Set(["UPDATE", "VOID", "CORRECT", "REVERT"]);

/**
 * Entities whose history is read-only here.
 *
 * An account's history is its holder's: their preferences, their locale, and
 * the role and access their managers gave them through forms that ask for a
 * password. Restoring any of it from an audit row would let one manager undo
 * another person's choice — re-subscribe them to email they opted out of —
 * with no password asked and no screen offering it.
 */
const NOT_REVERTIBLE_ENTITIES: ReadonlySet<AuditEntityType> = new Set(["User"]);

/**
 * Whether a restore of this change can be carried out: the question the
 * history panel asks before it offers one, answered by the rule `revertChange`
 * applies — so the panel never offers a restore the service would refuse.
 */
export function isRevertible(event: {
  readonly action: AuditAction;
  readonly entityType: AuditEntityType;
  readonly before: unknown;
}): boolean {
  return (
    REVERTIBLE.has(event.action) &&
    !NOT_REVERTIBLE_ENTITIES.has(event.entityType) &&
    event.before !== null &&
    typeof event.before === "object" &&
    !Array.isArray(event.before)
  );
}

/**
 * Whether undoing this change asks for the password again, as making it did.
 *
 * The operating terms — the zone, the currency and the peg, which a revert
 * puts back whole — and an advance's write-off, in either direction: each is
 * an act the forms guard with the password
 * (`2026-09-16-irreversible-acts-ask-for-the-password-again`), and a restore
 * from the trail is the same act by another door. The web asks before
 * `revertChange`, and the history panel shows the field for these alone.
 */
export function asksForPasswordToRevert(event: {
  readonly entityType: AuditEntityType;
  readonly before: unknown;
}): boolean {
  if (event.entityType === "Operation") return true;
  const before = event.before;
  return (
    event.entityType === "Debt" &&
    typeof before === "object" &&
    before !== null &&
    !Array.isArray(before) &&
    isWriteOffSnapshot(before as Prisma.JsonObject)
  );
}

/** `asksForPasswordToRevert` for one event of the trail, by its id; `false` for none. */
export async function eventAsksForPasswordToRevert(auditEventId: string): Promise<boolean> {
  const event = await prisma.auditEvent.findUnique({
    where: { id: auditEventId },
    select: { entityType: true, before: true },
  });
  return (
    event !== null &&
    asksForPasswordToRevert({ ...event, entityType: event.entityType as AuditEntityType })
  );
}

type Restore = (
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
) => Promise<unknown>;

/** Each money document's restore, by the document the trail names. */
const RESTORE: Record<MoneyDocument, Restore> = {
  revenue: restoreRevenue,
  expense: restoreExpense,
  contribution: restoreContribution,
  repayment: restoreRepayment,
  debt: restoreDebt,
  sale: restoreMotorcycleSale,
  payout: restorePayout,
  cashCount: restoreCashCount,
};

/** Each record written back in place, by the entity the trail names. */
const RESTORE_IN_PLACE: Partial<
  Record<AuditEntityType, (restore: SnapshotRestore) => Promise<void>>
> = {
  Motorcycle: restoreMotorcycle,
  MotorcyclePaper: restorePaper,
  DriverPaper: restoreDriverPaper,
  Driver: restoreDriver,
  Assignment: restoreAssignment,
  Operation: restoreOperatingTerms,
  FleetSettings: restoreFleetSettings,
  Task: restoreTask,
  LogEntry: restoreLogEntry,
  MotorcycleStandDown: restoreStandDown,
  MotorcycleTerms: restoreMotorcycleTerms,
  DriverSuspension: restoreSuspension,
  WorkingWeek: restoreWorkingWeek,
};

/**
 * Restores the live entity to the `before` snapshot of one audit event, and
 * records the restore as a REVERT.
 *
 * A money revert is a field write like any other: its mutation id is derived
 * from the event it undoes, so a revert sent twice — a double tap, a retry
 * after a lost answer — is answered as the one it is, never written twice and
 * never refused as a second void. Reverting the same event again later is
 * answered the same way: that change has been undone; what followed it is
 * undone by reverting what followed.
 */
export async function revertChange(
  auditEventId: string,
  reason: string,
  actor: Actor,
  now: Date = new Date(),
): Promise<void> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  const event = await prisma.auditEvent.findUnique({ where: { id: auditEventId } });
  if (!event) throw notFound("history.change");
  const action = event.action as AuditAction;
  const entityType = event.entityType as AuditEntityType;
  if (!isRevertible({ action, entityType, before: event.before })) {
    throw conflict("correction.notReversible", "This change cannot be reverted");
  }
  const before = event.before as Prisma.JsonObject;
  const document = documentOfEntity(entityType);

  if (document && isDocumentSnapshot(before)) {
    const lineageId = event.lineageId ?? event.entityId;
    await RESTORE[document](lineageId, before, changeReason, actor, revertMutationId(event.id));
    return;
  }
  if (document === "expense") {
    await restoreExpenseDetails(event.entityId, before, changeReason, actor);
    return;
  }
  if (document === "debt") {
    // A debt changes in place two ways: its details, and its write-off.
    const restore = isWriteOffSnapshot(before) ? restoreDebtWriteOff : restoreDebtDetails;
    await restore(event.entityId, before, changeReason, actor);
    return;
  }
  const restore = RESTORE_IN_PLACE[entityType];
  if (!restore) throw conflict("correction.notReversible", "This change cannot be reverted");
  const today = todayIn(await operatingTerms(), now);
  await restore({ id: event.entityId, snapshot: before, reason: changeReason, actor, today });
}

/**
 * Whether a money event's snapshot is the whole document — a void, a
 * correction, a revert of one — rather than the two text fields an UPDATE of
 * its details changed. Every document snapshot carries its lineage.
 */
function isDocumentSnapshot(snapshot: Prisma.JsonObject): boolean {
  return typeof snapshot.lineageId === "string";
}

/** The mutation id of the revert of one event: the same every time it is asked for. */
function revertMutationId(auditEventId: string): string {
  return derivedMutationId(`revert:${auditEventId}`);
}
