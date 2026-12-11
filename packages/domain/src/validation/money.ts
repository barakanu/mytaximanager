import { z } from "zod";
import {
  Account,
  DebtType,
  ExpenseCategory,
  RevenueType,
  ShortfallReason,
  paysForStandDown,
} from "../enums";
import { dueDateBreaches } from "../debt";
import { expenseCreditBreaches } from "../expense-credit";
import { transferBreaches } from "../ledger";
import { retentionBreaches } from "../retention";
import { takingsCostBreaches } from "../takings-cost";
import { revenueBreaches } from "../revenue";
import {
  addBreaches,
  amount,
  clientMutationId,
  day,
  longText,
  positiveAmount,
  shortText,
} from "./primitives";

/**
 * The money documents: what a form records and what the device queues; what
 * a correction replaces is `corrections.ts`. A rule a writer also applies is
 * stated once in its feature module and filed here field by field
 * (`addBreaches`).
 */

// ------------------------------------------------------------------- Revenue

export const revenueInputSchema = z
  .object({
    clientMutationId,
    motorcycleId: z.uuid(),
    date: day,
    amount,
    type: z.enum(RevenueType),
    reason: z.enum(ShortfallReason).nullish(),
    note: longText.nullish(),
    /**
     * The gap the driver still owes. Absent when the shortfall stays the
     * fleet's. The writer checks it is that gap: the target is the
     * motorcycle's, which this schema does not have.
     */
    arrears: positiveAmount.optional(),
  })
  // The target is the motorcycle's, which only the writer reads: the shortfall
  // rule waits for it there, the others are answered on the form.
  .superRefine((value, ctx) => addBreaches(ctx, revenueBreaches(value)));

export type RevenueInput = z.infer<typeof revenueInputSchema>;

/**
 * A record cancelled, and why. A void with no reason is a figure that changed
 * and nobody can say why, which is the one thing an append-only journal exists
 * to prevent.
 */
export const voidInputSchema = z.object({ id: z.uuid(), reason: shortText });

// ------------------------------------------------------------------ Expenses

export const expenseInputSchema = z
  .object({
    clientMutationId,
    date: day,
    category: z.enum(ExpenseCategory),
    amount: positiveAmount,
    /**
     * The account it is paid from. Absent (or ignored) when `onCredit`: nothing
     * leaves the drawer until the supplier debt is repaid.
     */
    account: z.enum(Account).optional(),
    /** The cost is owed, not paid: a supplier debt is written with it. */
    onCredit: z.boolean().optional(),
    /** When the supplier bill is due, if known; stored on the debt. */
    dueOn: day.nullish(),
    motorcycleId: z.uuid().nullish(),
    description: shortText,
    supplier: shortText.nullish(),
    /** The immobilisation a repair, its parts or a service of that motorcycle paid for. */
    standDownId: z.uuid().nullish(),
  })
  .refine((value) => value.category !== ExpenseCategory.DRIVER_ADVANCE, {
    message: "expense.useDebtForAdvance",
    path: ["category"],
  })
  .refine(
    (value) =>
      !value.standDownId || (Boolean(value.motorcycleId) && paysForStandDown(value.category)),
    { message: "expense.standDownNeedsRepair", path: ["standDownId"] },
  )
  .superRefine((value, ctx) => {
    const onCredit = value.onCredit === true;
    addBreaches(
      ctx,
      expenseCreditBreaches({
        onCredit,
        category: value.category,
        supplier: value.supplier ?? null,
      }),
    );
    // The debt is contracted the day of the cost. A cost that was paid opens
    // none, and a due date sent with it is not read.
    if (onCredit) {
      addBreaches(ctx, dueDateBreaches({ contractedOn: value.date, dueOn: value.dueOn }));
    }
  });

export type ExpenseInput = z.infer<typeof expenseInputSchema>;

/** Non-money fields a quick expense may fill in later from the expenses screen. */
export const expenseDetailsInputSchema = z.object({
  id: z.uuid(),
  supplier: shortText.nullish(),
  description: longText,
  reason: shortText,
});

export type ExpenseDetailsInput = z.infer<typeof expenseDetailsInputSchema>;

// ------------------------------------------------------------- Contributions

export const contributionInputSchema = z.object({
  clientMutationId,
  date: day,
  partnerId: z.uuid(),
  amount: positiveAmount,
  // Optional trace of a pegged foreign debit, stored as its own observation
  // (`contribution_transfers`) so a later change of peg does not rewrite history.
  // The two shapes are the column's own: a transfer of nothing is not a
  // transfer, and the database has always refused one, so the person hears it
  // on the field they typed it in rather than as a conflict with a record they
  // never mentioned. Fees of zero are ordinary and stay acceptable.
  foreignAmount: positiveAmount.nullish(),
  foreignFees: amount.nullish(),
  reference: shortText.nullish(),
  purpose: shortText.nullish(),
});

export type ContributionInput = z.infer<typeof contributionInputSchema>;

// ------------------------------------------------------- Sales and payouts

/** The price a motorcycle that left the fleet was sold for. */
export const saleInputSchema = z.object({
  clientMutationId,
  motorcycleId: z.uuid(),
  date: day,
  amount: positiveAmount,
  account: z.enum(Account).default("CASH"),
  note: longText.nullish(),
});

export type SaleInput = z.infer<typeof saleInputSchema>;

/** Money paid out to a partner. */
export const payoutInputSchema = z.object({
  clientMutationId,
  partnerId: z.uuid(),
  date: day,
  amount: positiveAmount,
  account: z.enum(Account).default("CASH"),
  reference: shortText.nullish(),
  note: longText.nullish(),
});

export type PayoutInput = z.infer<typeof payoutInputSchema>;

// ------------------------------------------------------------- Debts & loans

/**
 * Opening a debt.
 *
 * A supplier balance is a liability with no cash movement yet. A driver
 * advance leaves an account immediately; a cash loan arrives in one. Those
 * two carry the account the money moved. All three carry a client mutation
 * id: a supplier balance recorded twice moves no cash, but it doubles a
 * liability all the same.
 */
export const debtInputSchema = z
  .object({
    type: z.enum(DebtType),
    /** Who a supplier balance or a cash loan is owed to. An advance names its driver instead. */
    counterparty: shortText.nullish(),
    driverId: z.uuid().nullish(),
    initialAmount: positiveAmount,
    contractedOn: day,
    dueOn: day.nullish(),
    description: longText.nullish(),
    account: z.enum(Account).optional(),
    clientMutationId,
  })
  .superRefine((value, ctx) => {
    addBreaches(ctx, dueDateBreaches(value));
    if (value.type === DebtType.DRIVER_ARREARS) {
      ctx.addIssue({
        code: "custom",
        path: ["type"],
        message: "debt.arrearsWithTheDay",
      });
      return;
    }
    if (value.type === DebtType.DRIVER_LOAN) {
      if (!value.driverId) {
        ctx.addIssue({ code: "custom", path: ["driverId"], message: "debt.driverRequired" });
      }
      if (!value.account) {
        ctx.addIssue({ code: "custom", path: ["account"], message: "common.requiredField" });
      }
      return;
    }
    if (!value.counterparty?.trim()) {
      ctx.addIssue({ code: "custom", path: ["counterparty"], message: "common.requiredField" });
    }
    if (value.type === DebtType.CASH_LOAN && !value.account) {
      ctx.addIssue({ code: "custom", path: ["account"], message: "common.requiredField" });
    }
  });

export type DebtInput = z.infer<typeof debtInputSchema>;

export const repaymentInputSchema = z.object({
  clientMutationId,
  debtId: z.uuid(),
  date: day,
  amount: positiveAmount,
  account: z.enum(Account).default("CASH"),
  note: longText.nullish(),
});

export type RepaymentInput = z.infer<typeof repaymentInputSchema>;

/**
 * A day's takings with an advance collected out of them; the queue kind is
 * `revenue_with_retention`. The revenue's fields, `amount` being the takings
 * once the retention is carved out, and the retention: which advance, how
 * much, and which account receives it. The writer records the two as one
 * operation or not at all.
 *
 * A kind of its own rather than an optional field on `revenue`: a server that
 * does not know the field would drop it and record half the operation, where
 * an unknown kind is refused by name and stays on the device. The account
 * defaults to the cash box so an item queued before the account travelled
 * with the retention still applies; a device that means the maintenance fund
 * always sends the account.
 */
export const revenueWithRetentionInputSchema = revenueInputSchema
  .safeExtend({
    retention: z.object({
      debtId: z.uuid(),
      amount: positiveAmount,
      account: z.enum(Account).default("CASH"),
    }),
  })
  .superRefine((value, ctx) => {
    addBreaches(
      ctx,
      retentionBreaches({
        total: value.amount + value.retention.amount,
        type: value.type,
        retention: value.retention.amount,
      }),
    );
    // The gap is what was not handed over. A retention is carved out of what
    // was. The two are not one slip: the shortfall is recorded on its own,
    // and an old debt is collected from a later day.
    if (value.arrears != null) {
      ctx.addIssue({ code: "custom", path: ["arrears"], message: "debt.arrearsNotWithRetention" });
    }
  });

export type RevenueWithRetentionInput = z.infer<typeof revenueWithRetentionInputSchema>;

/**
 * A day's takings with the gap the driver still owes.
 *
 * A kind of its own, like a retention: a server that does not know the field
 * would drop it and record the takings alone, where an unknown kind is
 * refused by name and stays on the device. The amount is the gap. The writer
 * refuses one that is not the target less what was handed over.
 */
export const revenueWithArrearsInputSchema = revenueInputSchema.superRefine((value, ctx) => {
  if (value.arrears == null) {
    ctx.addIssue({ code: "custom", path: ["arrears"], message: "debt.arrearsIsTheGap" });
  }
});

/**
 * What was paid out of the takings before the rest was handed over.
 *
 * `amount` on the revenue is what the day earned: the notes in hand plus this
 * cost. The expense is written with the takings, from the account the
 * category uses, or not at all.
 */
export const takingsCostSchema = z.object({
  category: z.enum(ExpenseCategory),
  amount: positiveAmount,
  description: shortText,
});

/**
 * A day's takings with a cost paid out of them before the handover.
 *
 * A kind of its own, like a retention: a server that does not know the field
 * would drop it, record the takings and lose the cost, where an unknown kind
 * is refused by name and stays on the device. The cost may sit with the gap
 * the driver still owes; the amount of that gap is checked by the writer,
 * against the takings, the cost included.
 */
export const revenueWithTakingsCostInputSchema = revenueInputSchema
  .safeExtend({ takingsCost: takingsCostSchema })
  .superRefine((value, ctx) => {
    addBreaches(ctx, takingsCostBreaches({ ...value.takingsCost, takings: value.amount }));
  });

export type RevenueWithTakingsCostInput = z.infer<typeof revenueWithTakingsCostInputSchema>;

/**
 * Due date and free-text description of a debt.
 *
 * Money facts stay frozen; these two fields do not move cash, so they can be
 * corrected without voiding. Clearing `dueOn` is allowed — an open-ended debt
 * simply never shows as overdue.
 */
export const debtDetailsInputSchema = z.object({
  id: z.uuid(),
  dueOn: day.nullish(),
  description: longText.nullish(),
  reason: shortText,
});

export type DebtDetailsInput = z.infer<typeof debtDetailsInputSchema>;

/**
 * An advance written off: which one, and why. No amount — what is written off
 * is what is still owed — and no day: it is written off when it is recorded.
 */
export const debtWriteOffInputSchema = z.object({
  id: z.uuid(),
  reason: shortText,
});

export type DebtWriteOffInput = z.infer<typeof debtWriteOffInputSchema>;

// ------------------------------------------------- Adjustments and transfers

/**
 * A manual adjustment: the only way to move a balance without an underlying
 * operation, and the reason it exists is that a real discrepancy — a note lost
 * between a pocket and a cash box — should be reconciled in the open rather
 * than by quietly editing history.
 *
 * The direction is a choice rather than a minus sign. A signed field on a phone
 * keyboard is a typo waiting to reverse the sense of an entry, and the entry it
 * would reverse is one nobody can delete afterwards.
 */
export const adjustmentInputSchema = z.object({
  clientMutationId,
  date: day,
  account: z.enum(Account),
  direction: z.enum(["IN", "OUT"]),
  amount: positiveAmount,
  reason: shortText,
});

export type AdjustmentInput = z.infer<typeof adjustmentInputSchema>;

export const transferInputSchema = z
  .object({
    clientMutationId,
    date: day,
    amount: positiveAmount,
    from: z.enum(Account),
    to: z.enum(Account),
    label: shortText,
  })
  .superRefine((value, ctx) => addBreaches(ctx, transferBreaches(value)));

export type TransferInput = z.infer<typeof transferInputSchema>;
