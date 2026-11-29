import { type Prisma } from "@mtm/database";
import { type Account } from "@mtm/domain";
import { type ExpenseInput } from "@mtm/domain/validation";
import { type Actor } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { derivedMutationId } from "../shared/mutation-ids";
import { assertNoLiveRepayments, writeDebt } from "./debts";
import { type VoidRules, voidWithEvent } from "./lineage";

/**
 * The supplier-debt half of a cost on credit.
 *
 * The expense keeps the operation's mutation id, so a replay of the cost is
 * the replay of any paid expense. The debt's id is derived from it, so it is
 * the same on every replay, and the unpaid half can be found from the expense
 * alone. A correction voids that debt and writes a new one under a new
 * mutation id; the debt is not in the expense's lineage.
 */

/** The mutation id of the supplier debt written with the expense that carries `expenseMutationId`. */
export function creditDebtMutationId(expenseMutationId: string): string {
  return derivedMutationId(`expense-credit:${expenseMutationId}`);
}

/** Opens the supplier debt that is this cost's unpaid half. */
export async function writeCreditDebt(
  tx: Prisma.TransactionClient,
  input: ExpenseInput,
  actor: Actor,
): Promise<string> {
  return writeDebt(
    tx,
    {
      clientMutationId: creditDebtMutationId(input.clientMutationId),
      type: "SUPPLIER",
      counterparty: input.supplier ?? "",
      initialAmount: input.amount,
      contractedOn: input.date,
      dueOn: input.dueOn ?? null,
      description: input.description,
    },
    actor,
  );
}

/**
 * The supplier debt a stored expense names — as its locked row reads, or as a
 * snapshot of the trail kept it; null for a cost that was paid.
 */
export function creditDebtOf(expense: Prisma.JsonObject): string | null {
  return typeof expense.debtId === "string" ? expense.debtId : null;
}

/**
 * How an expense is voided — by a void, a correction and a revert alike. One
 * on credit has its supplier debt locked and judged with it, then voided
 * after the expense is flagged, so a repayment cannot land between the two.
 */
export const EXPENSE_VOID: VoidRules = {
  judge: async (tx, expense) => {
    const debtId = creditDebtOf(expense);
    if (!debtId) return;
    await lockRow(tx, "debts", debtId);
    await assertNoLiveRepayments(tx, debtId);
  },
  afterVoid: async (tx, expense, { reason, actorId, terms }) => {
    const debtId = creditDebtOf(expense);
    if (debtId) await voidWithEvent(tx, { document: "debt", id: debtId, reason, actorId, terms });
  },
};

/**
 * How a cost is settled, as it is stored and as a replay is compared: paid
 * from an account — the cash box unless the request names another — or owed
 * as a supplier debt, with no account at all.
 */
export function expenseSettlementFacts(input: ExpenseInput): {
  readonly account: Account | null;
  readonly onCredit: boolean;
} {
  const onCredit = input.onCredit === true;
  return {
    onCredit,
    account: onCredit ? null : (input.account ?? "CASH"),
  };
}
