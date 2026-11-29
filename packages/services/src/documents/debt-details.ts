import { type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  businessDayToDate,
  dateToBusinessDay,
  dueDateBreaches,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { type DebtDetailsInput, debtDetailsInputSchema } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { snapshotDay } from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { type DebtRecord, getDebt } from "./debt-balances";
import { restoredInput } from "./lineage";

/**
 * The due date and wording of a debt, completed after the money was recorded.
 *
 * Amount, party and type stay frozen; these fields move no cash, so they are
 * updated in place — with a reason, on the trail — rather than voided and
 * written again.
 */

/**
 * Corrects the due date and free-text description of a live debt.
 *
 * Amount, counterparty, type and repayments stay frozen. These fields do not
 * move cash; the money-facts trigger already allows them to change. The change
 * is audited, because a due date moved is an overdue debt that stopped showing.
 */
export async function updateDebtDetails(
  input: DebtDetailsInput,
  actor: Actor,
): Promise<DebtRecord> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  await prisma.$transaction((tx) =>
    writeDebtDetails(tx, input.id, input, { action: "UPDATE", reason, actorId: actor.id }),
  );
  return getDebt(input.id);
}

/**
 * Puts back the due date and description an UPDATE replaced, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day. The same body as the update, so a voided debt refuses
 * the one as it refuses the other, and a revert sent twice finds the details
 * already back and writes nothing the second time.
 */
export async function restoreDebtDetails(
  debtId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  const details = restoredInput(debtDetailsInputSchema, {
    id: debtId,
    dueOn: snapshotDay(snapshot.dueOn),
    description: snapshot.description,
    reason,
  });
  await prisma.$transaction((tx) =>
    writeDebtDetails(tx, debtId, details, { action: "REVERT", reason, actorId: actor.id }),
  );
}

async function writeDebtDetails(
  tx: Prisma.TransactionClient,
  debtId: string,
  details: {
    readonly dueOn?: BusinessDay | null | undefined;
    readonly description?: string | null | undefined;
  },
  change: {
    readonly action: "UPDATE" | "REVERT";
    readonly reason: string;
    readonly actorId: string;
  },
): Promise<void> {
  await lockRow(tx, "debts", debtId);
  const existing = await tx.debt.findUnique({
    where: { id: debtId },
    select: {
      id: true,
      voidedAt: true,
      contractedOn: true,
      dueOn: true,
      description: true,
      lineageId: true,
    },
  });
  if (!existing) throw notFound("debt.one");
  if (existing.voidedAt) throw conflict("correction.alreadyVoided", "Debt already voided");
  // The day it was contracted is the stored one, which this writer cannot
  // move: the rule its form and the opening schema apply, read against it.
  const [breach] = dueDateBreaches({
    contractedOn: dateToBusinessDay(existing.contractedOn),
    dueOn: details.dueOn,
  });
  if (breach) throw invalidInput(breach.messageKey, breach.message, breach.params);

  const wanted = {
    dueOn: details.dueOn ? businessDayToDate(details.dueOn) : null,
    description: details.description || null,
  };
  // Nothing to change is nothing to write, nor to put on the trail.
  if (
    existing.dueOn?.getTime() === wanted.dueOn?.getTime() &&
    existing.description === wanted.description
  ) {
    return;
  }
  const next = await tx.debt.update({
    where: { id: debtId },
    data: wanted,
    select: { dueOn: true, description: true },
  });

  // The two fields and nothing else: a snapshot without a lineage is what
  // tells `revertChange` that this change put back details, not a document.
  await recordAuditEvent(tx, {
    actorId: change.actorId,
    action: change.action,
    entityType: "Debt",
    entityId: debtId,
    reason: change.reason,
    lineageId: existing.lineageId,
    before: snapshotFor("Debt", { dueOn: existing.dueOn, description: existing.description }),
    after: snapshotFor("Debt", next),
  });
}
