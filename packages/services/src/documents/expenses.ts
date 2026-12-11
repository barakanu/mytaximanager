import { type Prisma, prisma } from "@mtm/database";
import {
  type OperatingTerms,
  businessDayToDate,
  dateToBusinessDay,
  draftExpenseEntry,
} from "@mtm/domain";
import { conflict, notFound } from "@mtm/domain/errors";
import { type ExpenseInput, expenseInputSchema } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import { snapshotDay } from "../audit/snapshot-values";
import { assertCostMayName } from "../fleet/stand-down-records";
import {
  type Lineage,
  type Succession,
  correctionOf,
  recordSuccession,
  restorationOf,
  restoredInput,
  storedSuccession,
  successorColumns,
  voidDocument,
} from "./lineage";
import {
  EXPENSE_VOID,
  creditDebtOf,
  expenseSettlementFacts,
  writeCreditDebt,
} from "./expense-credit";
import { EXPENSE_SELECTION, type ExpenseRecord } from "./expense-records";
import { postLedgerLines, recordOnce } from "../ledger/write-path";
import { type Actor, assertFleetManager } from "../shared/actor";
import { lockRow } from "../shared/locks";
import type { VoidRules } from "./lineage";

export {
  EXPENSE_SELECTION,
  type ExpenseCategoryTotal,
  type ExpenseFilter,
  type ExpenseRecord,
  type ExpenseScope,
  type MotorcycleExpenseTotal,
  expenseTotal,
  expenseTotalsByCategory,
  expenseTotalsByMotorcycle,
  getExpense,
  listExpenses,
  scopeWhere,
} from "./expense-records";

/** Money going out: paid from an account, or owed as a supplier debt. */

export interface RecordExpenseResult {
  readonly expense: ExpenseRecord;
  readonly alreadyRecorded: boolean;
}

/**
 * The one body that writes an expense, for a first entry, a correction and a
 * revert alike: judged, stored, posted from the account it was paid from, and,
 * for a successor, recorded in the trail.
 */
async function writeExpense(
  tx: Prisma.TransactionClient,
  input: ExpenseInput,
  actor: Actor,
  lineage?: Lineage,
  settledWithRevenueId?: string,
): Promise<ExpenseRecord> {
  if (input.category === "DRIVER_ADVANCE") {
    throw conflict(
      "expense.useDebtForAdvance",
      "A driver advance belongs on Debts, not as an expense",
    );
  }
  if (input.motorcycleId) {
    const exists = await tx.motorcycle.count({ where: { id: input.motorcycleId } });
    if (exists === 0) throw notFound("motorcycle.one");
  }
  if (input.standDownId) await assertCostMayName(tx, input.standDownId, input.motorcycleId);

  const { onCredit, account } = expenseSettlementFacts(input);
  const debtId = onCredit ? await writeCreditDebt(tx, input, actor) : null;

  const expense = await tx.expense.create({
    data: {
      date: businessDayToDate(input.date),
      category: input.category,
      amount: input.amount,
      account,
      debtId,
      settledWithRevenueId: settledWithRevenueId ?? null,
      motorcycleId: input.motorcycleId ?? null,
      description: input.description,
      supplier: input.supplier ?? null,
      standDownId: input.standDownId ?? null,
      ...successorColumns(lineage),
      clientMutationId: input.clientMutationId,
      createdById: actor.id,
    },
    select: EXPENSE_SELECTION,
  });
  if (account) {
    await postLedgerLines(
      tx,
      [
        draftExpenseEntry({
          id: expense.id,
          date: input.date,
          amount: input.amount,
          account,
        }),
      ],
      actor.id,
    );
  }
  await recordSuccession(tx, "expense", expense.id, actor.id, lineage);
  return expense;
}

/**
 * A cost paid out of a day's takings, written in that takings' transaction.
 *
 * The same body as any paid expense, plus the revenue it was settled from.
 * The mutation id is the caller's, derived from the takings', so a replay
 * writes the same row.
 */
export async function writeExpenseFromTakings(
  tx: Prisma.TransactionClient,
  input: ExpenseInput,
  actor: Actor,
  settledWithRevenueId: string,
): Promise<ExpenseRecord> {
  return writeExpense(tx, input, actor, undefined, settledWithRevenueId);
}

/**
 * An expense write, once however often it arrives. One mutation id, one
 * expense: the same day, amount, account, category, motorcycle and
 * immobilisation — and, for a successor, the same place in its lineage.
 */
async function expenseOnce(
  input: ExpenseInput,
  succession: Succession,
  write: (tx: Prisma.TransactionClient, terms: OperatingTerms) => Promise<ExpenseRecord>,
): Promise<RecordExpenseResult> {
  const { result, alreadyRecorded } = await recordOnce({
    find: () =>
      prisma.expense.findUnique({
        where: { clientMutationId: input.clientMutationId },
        select: EXPENSE_SELECTION,
      }),
    storedFacts: (stored) => ({
      date: stored.date,
      amount: stored.amount,
      account: stored.account,
      onCredit: stored.debt !== null,
      category: stored.category,
      motorcycleId: stored.motorcycle?.id ?? null,
      standDownId: stored.standDown?.id ?? null,
      ...storedSuccession(stored, succession),
    }),
    requestFacts: {
      date: input.date,
      amount: input.amount,
      ...expenseSettlementFacts(input),
      category: input.category,
      motorcycleId: input.motorcycleId ?? null,
      standDownId: input.standDownId ?? null,
      ...succession,
    },
    day: input.date,
    replay: (stored) => stored,
    write: (terms) => prisma.$transaction((tx) => write(tx, terms)),
  });
  return { expense: result, alreadyRecorded };
}

export async function recordExpense(
  input: ExpenseInput,
  actor: Actor,
): Promise<RecordExpenseResult> {
  await assertFleetManager(actor);
  return expenseOnce(input, {}, (tx) => writeExpense(tx, input, actor));
}

/**
 * Voids an expense.
 *
 * Same shape as voiding a day's takings, and for the same reason: the row is
 * kept, flagged, and offset by the opposite of what it put in the ledger.
 */
/**
 * How an expense is voided.
 *
 * One settled from a day's takings locks that revenue first — the takings'
 * own void locks the revenue, then this expense, and the two must take the
 * locks in one order. It is refused while those takings are still live: the
 * cost is part of the day, and voiding it alone would put the cost back into
 * the drawer the notes never brought.
 */
export function expenseVoid(id: string): VoidRules {
  return {
    ...EXPENSE_VOID,
    lockFirst: async (tx) => {
      const row = await tx.expense.findUnique({
        where: { id },
        select: { settledWithRevenueId: true },
      });
      if (row?.settledWithRevenueId) await lockRow(tx, "revenues", row.settledWithRevenueId);
    },
    judge: async (tx, expense) => {
      await EXPENSE_VOID.judge?.(tx, expense);
      const revenueId = expense.settledWithRevenueId;
      if (typeof revenueId !== "string") return;
      const revenue = await tx.revenue.findUnique({
        where: { id: revenueId },
        select: { voidedAt: true },
      });
      if (revenue && revenue.voidedAt === null) {
        throw conflict(
          "takingsCost.voidWithTheDay",
          "A cost paid from the takings is voided with the day's takings",
        );
      }
    },
  };
}

export async function voidExpense(expenseId: string, reason: string, actor: Actor): Promise<void> {
  await assertFleetManager(actor);
  await voidDocument({
    ...expenseVoid(expenseId),
    document: "expense",
    id: expenseId,
    reason,
    actorId: actor.id,
  });
}

/**
 * Replaces a live expense with corrected money facts under the same lineage.
 *
 * Free-text details alone still go through `updateExpenseDetails`; this path
 * voids and rewrites when the amount, day, account, category or motorcycle must
 * move — the same way a day's takings are corrected.
 */
export async function correctExpense(
  expenseId: string,
  input: ExpenseInput,
  reason: string,
  actor: Actor,
): Promise<RecordExpenseResult> {
  await assertFleetManager(actor);
  const changeReason = requireChangeReason(reason);
  return expenseOnce(input, { correctsId: expenseId }, async (tx, terms) => {
    const lineage = await correctionOf(tx, {
      ...expenseVoid(expenseId),
      document: "expense",
      id: expenseId,
      reason: changeReason,
      actorId: actor.id,
      terms,
    });
    return writeExpense(tx, input, actor, lineage);
  });
}

/**
 * Writes an expense of a lineage back as a snapshot of the trail kept it, for
 * `revertChange`, refused, like every writer here, to anyone who does not
 * record the fleet's day.
 */
export async function restoreExpense(
  lineageId: string,
  snapshot: Prisma.JsonObject,
  reason: string,
  actor: Actor,
  clientMutationId: string,
): Promise<RecordExpenseResult> {
  await assertFleetManager(actor);
  if (typeof snapshot.settledWithRevenueId === "string") {
    throw conflict(
      "takingsCost.revertWithTheDay",
      "A cost paid from the takings is restored with the day's takings",
    );
  }
  // The due date is the debt's, not the expense's: read from the debt the
  // snapshot names, which a void keeps.
  const owedAs = creditDebtOf(snapshot);
  const debt = owedAs
    ? await prisma.debt.findUnique({ where: { id: owedAs }, select: { dueOn: true } })
    : null;
  const input = restoredInput(expenseInputSchema, {
    clientMutationId,
    date: snapshotDay(snapshot.date),
    category: snapshot.category,
    amount: snapshot.amount,
    motorcycleId: snapshot.motorcycleId,
    description: snapshot.description,
    supplier: snapshot.supplier,
    standDownId: snapshot.standDownId,
    dueOn: debt?.dueOn ? dateToBusinessDay(debt.dueOn) : null,
    ...(owedAs ? { onCredit: true } : { account: snapshot.account }),
  });
  return expenseOnce(input, { lineageId }, async (tx, terms) => {
    const lineage = await restorationOf(tx, {
      document: "expense",
      lineageId,
      reason,
      actorId: actor.id,
      terms,
      rules: expenseVoid,
    });
    return writeExpense(tx, input, actor, lineage);
  });
}
