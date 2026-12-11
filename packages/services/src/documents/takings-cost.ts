import { type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type TakingsCost,
  takingsCostAccount,
  takingsCostBreaches,
} from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import type { ExpenseInput } from "@mtm/domain/validation";
import { type Actor } from "../shared/actor";
import { derivedMutationId } from "../shared/mutation-ids";
import { expenseVoid, writeExpenseFromTakings } from "./expenses";
import { type VoidRules, voidWithEvent } from "./lineage";

/**
 * The cost paid out of a day's takings.
 *
 * The takings keep the operation's mutation id. The expense's is derived
 * from it, so a replay writes the same cost, and the cost can be found from
 * the takings alone. A correction voids that expense with the takings and
 * writes another on the successor; the expense is not in the takings' lineage.
 */

/** The mutation id of the cost written with the takings that carry `revenueMutationId`. */
function takingsCostMutationId(revenueMutationId: string): string {
  return derivedMutationId(`takings-cost:${revenueMutationId}`);
}

/** The takings a cost is settled from, as the expense needs them. */
export interface TakingsForCost {
  readonly id: string;
  readonly clientMutationId: string;
  readonly day: BusinessDay;
  readonly motorcycleId: string;
  /** What the day earned, which the cost is part of and cannot exceed. */
  readonly earned: number;
}

/** Writes the expense a day's takings settled, in the takings' own transaction. */
export async function writeTakingsCost(
  tx: Prisma.TransactionClient,
  revenue: TakingsForCost,
  cost: TakingsCost,
  actor: Actor,
): Promise<void> {
  const [breach] = takingsCostBreaches({ ...cost, takings: revenue.earned });
  if (breach) throw invalidInput(breach.messageKey, breach.message, breach.params);
  const input: ExpenseInput = {
    clientMutationId: takingsCostMutationId(revenue.clientMutationId),
    date: revenue.day,
    category: cost.category,
    amount: cost.amount,
    account: takingsCostAccount(cost.category),
    description: cost.description,
    motorcycleId: revenue.motorcycleId,
  };
  await writeExpenseFromTakings(tx, input, actor, revenue.id);
}

/**
 * The cost settled from these takings, live or already voided with them.
 *
 * A correction reads it while the takings are still live. A revert reads it
 * from the snapshot's takings, whose expense was voided when they were
 * superseded. The row is the cost either way; the void flag is the trail.
 */
export async function takingsCostOf(revenueId: string): Promise<TakingsCost | null> {
  const row = await prisma.expense.findUnique({
    where: { settledWithRevenueId: revenueId },
    select: { category: true, amount: true, description: true },
  });
  if (!row) return null;
  return { category: row.category, amount: row.amount, description: row.description };
}

/** The live cost settled from these takings, voided with them. */
export function takingsCostOnVoid(): Pick<VoidRules, "afterVoid"> {
  return {
    afterVoid: async (tx, revenue, { reason, actorId, terms }) => {
      const revenueId = typeof revenue.id === "string" ? revenue.id : null;
      if (!revenueId) return;
      const cost = await tx.expense.findUnique({
        where: { settledWithRevenueId: revenueId },
        select: { id: true, voidedAt: true },
      });
      if (!cost || cost.voidedAt) return;
      await voidWithEvent(tx, {
        ...expenseVoid(cost.id),
        document: "expense",
        id: cost.id,
        reason,
        actorId,
        terms,
      });
    },
  };
}
