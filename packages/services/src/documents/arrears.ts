import { type Prisma } from "@mtm/database";
import { arrearsGap } from "@mtm/domain";
import { conflict, invalidInput } from "@mtm/domain/errors";
import { type RevenueInput } from "@mtm/domain/validation";
import { type Actor } from "../shared/actor";
import { lockRow } from "../shared/locks";
import { derivedMutationId } from "../shared/mutation-ids";
import { assertDriverStillThere } from "./advances";
import { writeDebt } from "./debts";
import { type VoidRules, voidWithEvent } from "./lineage";

/**
 * The receivable half of a short day.
 *
 * The takings keep the operation's mutation id. The debt's is derived from
 * it, so a replay writes the same debt, and the receivable can be found from
 * the takings alone. A correction voids that debt and writes a new one; the
 * debt is not in the takings' lineage.
 */

/** The mutation id of the shortfall written with the takings that carry `revenueMutationId`. */
function arrearsDebtMutationId(revenueMutationId: string): string {
  return derivedMutationId(`revenue-arrears:${revenueMutationId}`);
}

/** The shortfall a stored day's takings name, or null when the gap stayed the fleet's. */
function arrearsDebtOf(revenue: Prisma.JsonObject): string | null {
  return typeof revenue.arrearsDebtId === "string" ? revenue.arrearsDebtId : null;
}

/**
 * Opens the receivable for the gap, when the request says the driver owes it.
 *
 * Nothing otherwise. The amount has to be the gap: the target less what was
 * handed over, on a day that owed the target and was not a planned stand-down
 * or an agreed half day. Nobody on duty means nobody to owe it.
 */
export async function openArrears(
  tx: Prisma.TransactionClient,
  input: RevenueInput,
  actor: Actor,
  driverId: string | null,
  owesTarget: boolean,
  settled: { readonly type: RevenueInput["type"]; readonly target: number },
): Promise<string | null> {
  const asked = input.arrears ?? null;
  if (asked === null) return null;
  const gap = arrearsGap({
    target: settled.target,
    handedOver: input.amount,
    type: settled.type,
    reason: input.reason ?? null,
    owesTarget,
  });
  if (asked !== gap) {
    throw invalidInput(
      "debt.arrearsIsTheGap",
      "The shortfall owed is the gap under the target, neither more nor less",
      { amount: gap },
    );
  }
  if (driverId === null) {
    throw invalidInput(
      "debt.arrearsNeedDriver",
      "Nobody was on duty that day to owe the shortfall",
    );
  }
  await assertDriverStillThere(tx, { driverId, contractedOn: input.date });
  return writeDebt(
    tx,
    {
      clientMutationId: arrearsDebtMutationId(input.clientMutationId),
      type: "DRIVER_ARREARS",
      driverId,
      initialAmount: asked,
      contractedOn: input.date,
      dueOn: null,
      description: null,
    },
    actor,
  );
}

/**
 * How a day's takings are voided when they opened a shortfall.
 *
 * The debt is locked and judged with them, then voided after the takings are
 * flagged, so a repayment cannot land between the two. One already collected
 * refuses the void: the cash that came back has its own record.
 */
export function arrearsOnVoid(): Pick<VoidRules, "judge" | "afterVoid"> {
  return {
    judge: async (tx, revenue) => {
      const debtId = arrearsDebtOf(revenue);
      if (!debtId) return;
      await lockRow(tx, "debts", debtId);
      const live = await tx.repayment.count({ where: { debtId, voidedAt: null } });
      if (live > 0) {
        throw conflict(
          "debt.arrearsCollected",
          "The shortfall has been collected; void that repayment before changing the day",
        );
      }
    },
    afterVoid: async (tx, revenue, { reason, actorId, terms }) => {
      const debtId = arrearsDebtOf(revenue);
      if (debtId) await voidWithEvent(tx, { document: "debt", id: debtId, reason, actorId, terms });
    },
  };
}
