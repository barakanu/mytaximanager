import { z } from "zod";
import { Account } from "../enums";
import { correctionFields } from "./corrections";
import { amount, clientMutationId, day, shortText } from "./primitives";

/**
 * A count of one account on one day.
 *
 * What was counted, and nothing about the books: the balance is read when the
 * count is recorded, so a form cannot send a figure the books have since left
 * behind. The reason is optional here and required by `cashCountBreaches`
 * once the gap is known — a matching count has none to give.
 */
export const cashCountInputSchema = z.object({
  clientMutationId,
  date: day,
  account: z.enum(Account),
  counted: amount,
  note: shortText.nullish(),
});

export type CashCountInput = z.infer<typeof cashCountInputSchema>;

/** Replacing a live count: the same figures, the record it replaces, and why. */
export const correctCashCountInputSchema = cashCountInputSchema.safeExtend(correctionFields);
