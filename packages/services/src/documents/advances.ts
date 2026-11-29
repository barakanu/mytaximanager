import { type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, dateToBusinessDay } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { DebtWriteOffInput } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { restoredOptionalText } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { type DebtRecord, getDebt, outstandingOn } from "./debt-balances";

/**
 * What is particular to a driver's advance beyond the debt it is: it
 * is granted only to a driver still with the fleet on its day, and written off
 * when the driver will not bring it back — no longer a receivable, with no
 * cash moved, since the money left the box when the advance was granted, and
 * who, when and why kept on the advance and on the trail.
 *
 * A write-off changes three columns of the debt in place, the only money-fact
 * columns besides the void's and the details a manager may still change
 * (`debts_facts_are_immutable`); what was written off is what the balance rule
 * says was still owed, and the database keeps it from moving afterwards.
 */

/**
 * An advance is granted to a driver still with the fleet on its day: dated
 * after the day they left, it is money handed to someone who was no longer
 * there, and the refusal says so. Dated on or before it — an advance typed
 * late — it is recorded like any other.
 */
export async function assertDriverStillThere(
  tx: Prisma.TransactionClient,
  advance: { readonly driverId?: string | null | undefined; readonly contractedOn: BusinessDay },
): Promise<void> {
  if (!advance.driverId) return;
  const driver = await tx.driver.findUnique({
    where: { id: advance.driverId },
    select: { status: true, leftOn: true },
  });
  if (driver?.status !== "LEFT" || !driver.leftOn) return;
  const leftOn = dateToBusinessDay(driver.leftOn);
  if (advance.contractedOn > leftOn) {
    throw conflict("debt.driverLeft", "The driver had left the fleet by that day", {
      day: leftOn,
    });
  }
}

/**
 * A written-off advance is neither voided nor corrected: the write-off is
 * reverted first, so a successor is never born carrying another debt's loss.
 */
export async function assertNotWrittenOff(
  tx: Prisma.TransactionClient,
  debtId: string,
): Promise<void> {
  const debt = await tx.debt.findUnique({ where: { id: debtId }, select: { writtenOffAt: true } });
  if (debt?.writtenOffAt) {
    throw conflict("debt.writtenOff", "Revert the write-off before voiding the debt");
  }
}

/** What a write-off sets, and nothing else: the trail's snapshot of one. */
const WRITE_OFF_SELECT = {
  writtenOffAt: true,
  writtenOffById: true,
  writeOffReason: true,
} as const;

/** A debt as it stands when nothing is written off. */
const NOT_WRITTEN_OFF = { writtenOffAt: null, writtenOffById: null, writeOffReason: null };

/**
 * Writes off an advance the driver will not bring back, saying why.
 *
 * It stops being a receivable: nothing is outstanding on it any more, it
 * leaves the open lists and the capital's net worth, and no cash moves — the
 * money left the box when the advance was granted. What is written off is
 * what the balance rule says is still owed. The row keeps who and when, the
 * trail an UPDATE with the reason; reverting that change on the trail puts
 * the advance back as owed.
 */
export async function writeOffAdvance(
  input: DebtWriteOffInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<DebtRecord> {
  const reason = requireChangeReason(input.reason);
  await prisma.$transaction((tx) => writeOffAdvances(tx, [input.id], { actor, reason, now }));
  return getDebt(input.id);
}

/**
 * Writes off each advance named, in the caller's transaction — a driver's
 * leaving writes off the ones the manager chose with it, or none. Each is
 * locked first, so a collection cannot land between the balance read and
 * the write-off. One already written off is left as it is: a form sent twice
 * writes nothing the second time. `driverId`, when given, is the one driver
 * every advance must be of. Refused, like every writer here, to anyone who
 * does not record the fleet's day.
 */
export async function writeOffAdvances(
  tx: Prisma.TransactionClient,
  debtIds: readonly string[],
  change: { readonly actor: Actor; readonly reason: string; readonly now: Date },
  driverId?: string,
): Promise<void> {
  await assertFleetManager(change.actor);
  const actorId = change.actor.id;
  for (const id of debtIds) {
    await lockRow(tx, "debts", id);
    const debt = await tx.debt.findUnique({
      where: { id },
      select: { type: true, driverId: true, voidedAt: true, lineageId: true, ...WRITE_OFF_SELECT },
    });
    if (!debt) throw notFound("debt.one");
    if (
      (debt.type !== "DRIVER_LOAN" && debt.type !== "DRIVER_ARREARS") ||
      (driverId !== undefined && debt.driverId !== driverId)
    ) {
      throw invalidInput(
        "debt.writeOffAdvanceOnly",
        "Only what this driver owes is written off here",
      );
    }
    if (debt.voidedAt) throw conflict("correction.alreadyVoided", "Debt already voided");
    if (debt.writtenOffAt) continue;
    if ((await outstandingOn(tx, id)) <= 0) {
      throw conflict("debt.nothingToWriteOff", "Nothing is owed on this advance");
    }
    const after = await tx.debt.update({
      where: { id },
      data: { writtenOffAt: change.now, writtenOffById: actorId, writeOffReason: change.reason },
      select: WRITE_OFF_SELECT,
    });
    // The three fields and nothing else: a snapshot without a lineage is what
    // tells `revertChange` this change was not a whole document.
    await recordAuditEvent(tx, {
      actorId,
      action: "UPDATE",
      entityType: "Debt",
      entityId: id,
      reason: change.reason,
      lineageId: debt.lineageId,
      before: snapshotFor("Debt", NOT_WRITTEN_OFF),
      after: snapshotFor("Debt", after),
    });
  }
}

/** Whether a Debt UPDATE on the trail was a write-off (or its revert), not its details. */
export function isWriteOffSnapshot(snapshot: Prisma.JsonObject): boolean {
  return "writtenOffAt" in snapshot;
}

/**
 * Puts a debt's write-off back as a change on its trail found it, for
 * `revertChange`: reverting a write-off makes the advance owed again, and
 * reverting that revert writes it off again as it was — the same instant,
 * person and reason. Refused, like the write-off, on a voided debt or one
 * with nothing left owing; a revert sent twice finds the state already back
 * and writes nothing.
 */
export async function restoreDebtWriteOff(
  debtId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  const writtenOffAt =
    typeof snapshot.writtenOffAt === "string" ? new Date(snapshot.writtenOffAt) : null;
  const wanted = writtenOffAt
    ? {
        writtenOffAt,
        writtenOffById: restoredOptionalText(snapshot.writtenOffById),
        writeOffReason: restoredOptionalText(snapshot.writeOffReason),
      }
    : NOT_WRITTEN_OFF;

  await prisma.$transaction(async (tx) => {
    await lockRow(tx, "debts", debtId);
    const existing = await tx.debt.findUnique({
      where: { id: debtId },
      select: { voidedAt: true, lineageId: true, ...WRITE_OFF_SELECT },
    });
    if (!existing) throw notFound("debt.one");
    if (existing.voidedAt) throw conflict("correction.alreadyVoided", "Debt already voided");
    if ((existing.writtenOffAt === null) === (wanted.writtenOffAt === null)) return;
    if (wanted.writtenOffAt && (await outstandingOn(tx, debtId)) <= 0) {
      throw conflict("debt.nothingToWriteOff", "Nothing is owed on this advance");
    }
    const after = await tx.debt.update({
      where: { id: debtId },
      data: wanted,
      select: WRITE_OFF_SELECT,
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "REVERT",
      entityType: "Debt",
      entityId: debtId,
      reason,
      lineageId: existing.lineageId,
      before: snapshotFor("Debt", {
        writtenOffAt: existing.writtenOffAt,
        writtenOffById: existing.writtenOffById,
        writeOffReason: existing.writeOffReason,
      }),
      after: snapshotFor("Debt", after),
    });
  });
}
