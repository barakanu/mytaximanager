import { type Prisma, prisma } from "@mtm/database";
import { creditWordingBreaches } from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import { type ExpenseDetailsInput, expenseDetailsInputSchema } from "@mtm/domain/validation";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { EXPENSE_SELECTION, type ExpenseRecord } from "./expenses";
import { restoredInput } from "./lineage";

/**
 * The wording of an expense, completed after the money was recorded.
 *
 * Supplier and description move no cash, so they are updated in place — with
 * a reason, on the trail — rather than voided and written again like the
 * figures are.
 */

/**
 * Fills in the non-money fields a quick expense left blank at the pump.
 *
 * Amount, date, account, category and motorcycle stay frozen — the money-facts
 * trigger refuses those. Supplier and description do not move cash, so they
 * can be completed later without voiding the row — except the supplier of a
 * cost on credit, who is the party of its debt (`creditWordingBreaches`). A
 * reason is required so the trail can say why the wording changed.
 */
export async function updateExpenseDetails(
  input: ExpenseDetailsInput,
  actor: Actor,
): Promise<ExpenseRecord> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  return prisma.$transaction((tx) =>
    writeExpenseDetails(tx, input.id, input, { action: "UPDATE", reason, actorId: actor.id }),
  );
}

/**
 * Puts back the wording an UPDATE replaced, for `revertChange`, refused, like
 * every writer here, to anyone who does not record the fleet's day. The same
 * body as the update, so a voided expense refuses the one as it refuses the
 * other, and a revert sent twice — a double tap, a retry after a lost answer —
 * finds the wording already back and writes nothing the second time.
 */
export async function restoreExpenseDetails(
  expenseId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
): Promise<void> {
  await assertFleetManager(actor);
  const details = restoredInput(expenseDetailsInputSchema, {
    id: expenseId,
    supplier: snapshot.supplier,
    description: snapshot.description,
    reason,
  });
  await prisma.$transaction((tx) =>
    writeExpenseDetails(tx, expenseId, details, { action: "REVERT", reason, actorId: actor.id }),
  );
}

async function writeExpenseDetails(
  tx: Prisma.TransactionClient,
  expenseId: string,
  details: { readonly supplier?: string | null | undefined; readonly description: string },
  change: {
    readonly action: "UPDATE" | "REVERT";
    readonly reason: string;
    readonly actorId: string;
  },
): Promise<ExpenseRecord> {
  await lockRow(tx, "expenses", expenseId);
  const existing = await tx.expense.findUnique({
    where: { id: expenseId },
    select: {
      id: true,
      voidedAt: true,
      supplier: true,
      description: true,
      lineageId: true,
      debtId: true,
    },
  });
  if (!existing) throw notFound("expense.one");
  if (existing.voidedAt) throw conflict("correction.alreadyVoided", "Expense already voided");

  const wording = { supplier: details.supplier ?? null, description: details.description };
  // The wording is free, but who a cost on credit is owed to is its debt's
  // party: this writer of the name leaves it as the debt has it.
  const [breach] = creditWordingBreaches(
    { onCredit: existing.debtId !== null, supplier: existing.supplier },
    wording.supplier,
  );
  if (breach) throw invalidInput(breach.messageKey, breach.message, breach.params);
  // Nothing to change is nothing to write, nor to put on the trail.
  if (existing.supplier === wording.supplier && existing.description === wording.description) {
    return tx.expense.findUniqueOrThrow({ where: { id: expenseId }, select: EXPENSE_SELECTION });
  }
  const updated = await tx.expense.update({
    where: { id: expenseId },
    data: wording,
    select: EXPENSE_SELECTION,
  });

  // The two fields and nothing else: a snapshot without a lineage is what
  // tells `revertChange` that this change put back details, not a document.
  await recordAuditEvent(tx, {
    actorId: change.actorId,
    action: change.action,
    entityType: "Expense",
    entityId: expenseId,
    reason: change.reason,
    lineageId: existing.lineageId,
    before: snapshotFor("Expense", {
      supplier: existing.supplier,
      description: existing.description,
    }),
    after: snapshotFor("Expense", { supplier: updated.supplier, description: updated.description }),
  });
  return updated;
}
