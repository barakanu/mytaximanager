import { z } from "zod";
import {
  contributionInputSchema,
  debtInputSchema,
  expenseInputSchema,
  payoutInputSchema,
  repaymentInputSchema,
  revenueInputSchema,
  saleInputSchema,
  takingsCostSchema,
} from "./money";
import { takingsCostBreaches } from "../takings-cost";
import { addBreaches, shortText } from "./primitives";

/**
 * What replaces a live money document: the create schema of `money.ts`, the
 * record it replaces, and why.
 */

/**
 * What a correction carries beyond the create payload: the live document it
 * replaces, and the mandatory comment that explains why.
 *
 * `changeReason` is named apart from a revenue's shortfall `reason` (and from
 * a void's `reason`) so a form can send both without one shadowing the other.
 * Added with `safeExtend`, which keeps the create schema's own rules.
 */
export const correctionFields = {
  id: z.uuid(),
  changeReason: shortText,
};

/** Replacing a live revenue; the queue kind is `correct_revenue`. */
export const correctRevenueInputSchema = revenueInputSchema.safeExtend(correctionFields);

/**
 * The same correction when the successor still leaves the gap owed.
 *
 * Its own kind, for the same reason as `revenue_with_arrears`: dropping the
 * field would correct the takings and lose the receivable.
 */
export const correctRevenueWithArrearsInputSchema = correctRevenueInputSchema.superRefine(
  (value, ctx) => {
    if (value.arrears == null) {
      ctx.addIssue({ code: "custom", path: ["arrears"], message: "debt.arrearsIsTheGap" });
    }
  },
);

/**
 * The same correction when the day had, or gains, a cost paid from the takings.
 *
 * Its own kind: dropping the cost would correct the takings and leave the
 * drawer the cost higher. `takingsCost` replaces the one the day had.
 * `dropTakingsCost` removes it. Neither means the correction kept the cost,
 * which is the plain `correct_revenue` kind, not this one.
 */
export const correctRevenueWithTakingsCostInputSchema = correctRevenueInputSchema
  .safeExtend({
    takingsCost: takingsCostSchema.optional(),
    dropTakingsCost: z.literal(true).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.takingsCost) {
      addBreaches(ctx, takingsCostBreaches({ ...value.takingsCost, takings: value.amount }));
    } else if (value.dropTakingsCost !== true) {
      ctx.addIssue({ code: "custom", path: ["takingsCost"], message: "takingsCost.sayWhich" });
    }
  });

/** Replacing a live expense; the queue kind is `correct_expense`. */
export const correctExpenseInputSchema = expenseInputSchema.safeExtend(correctionFields);

/** Replacing a live debt; the queue kind is `correct_debt`. */
export const correctDebtInputSchema = debtInputSchema.safeExtend(correctionFields);

/** Replacing a live repayment; the queue kind is `correct_repayment`. */
export const correctRepaymentInputSchema = repaymentInputSchema.safeExtend(correctionFields);

/**
 * Desk-side money corrections (not on the field queue): same shape as creates,
 * plus the document id and the change comment.
 */
export const correctContributionInputSchema = contributionInputSchema.safeExtend(correctionFields);

export const correctSaleInputSchema = saleInputSchema.safeExtend(correctionFields);

export const correctPayoutInputSchema = payoutInputSchema.safeExtend(correctionFields);

/**
 * Splits a correction payload into the document id, the change comment, and
 * the create-shaped input the service writers already take.
 */
export function splitCorrection<T extends { id: string; changeReason: string }>(
  payload: T,
): { id: string; changeReason: string; input: Omit<T, "id" | "changeReason"> } {
  const { id, changeReason, ...input } = payload;
  return { id, changeReason, input };
}
