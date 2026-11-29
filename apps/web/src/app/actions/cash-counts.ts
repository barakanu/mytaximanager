"use server";

import { correctCashCount, recordCashCount, voidCashCount } from "@mtm/services";
import {
  cashCountInputSchema,
  correctCashCountInputSchema,
  splitCorrection,
} from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import {
  type FormState,
  afterCreate,
  failure,
  formRefusal,
  revalidateEverything,
  voidEntry,
} from "@/lib/form-action";
import { amounts, text } from "@/lib/form-fields";

/**
 * Counting an account: what was in the drawer, recorded by a manager.
 *
 * The books are read when the count is saved, so the form sends the counted
 * figure and not a balance. A correction is the same write against the live
 * count; a void reverses the gap it posted.
 */

async function countedFields(formData: FormData) {
  const money = await amounts(formData, { counted: "operating" });
  if ("refusal" in money) return money;
  return {
    fields: {
      clientMutationId: text(formData, "clientMutationId"),
      date: text(formData, "date"),
      account: text(formData, "account"),
      note: text(formData, "note"),
      ...money.values,
    },
  };
}

export async function createCashCount(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await countedFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = cashCountInputSchema.safeParse(read.fields);
  if (!parsed.success) return formRefusal(parsed.error);

  let count: { readonly id: string };
  try {
    ({ count } = await recordCashCount(parsed.data, user));
  } catch (error) {
    // The form shows the books as its page read them, and the count is judged
    // against the books as they are now. A refusal is answered with the page
    // read again, so "say why they differ" stands beside the figure it means.
    revalidateEverything();
    return failure(error, "cashbook.count.create.failed");
  }
  revalidateEverything();
  return afterCreate("cashCount", count);
}

export async function correctCashCountEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const read = await countedFields(formData);
  if ("refusal" in read) return read.refusal;
  const parsed = correctCashCountInputSchema.safeParse({
    ...read.fields,
    id: text(formData, "id"),
    changeReason: text(formData, "changeReason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  const { id, changeReason, input } = splitCorrection(parsed.data);
  let count: { readonly id: string };
  try {
    ({ count } = await correctCashCount(id, input, changeReason, user));
  } catch (error) {
    return failure(error, "cashbook.count.correct.failed");
  }
  revalidateEverything();
  // The page the form was on is the voided count; opening the successor
  // is where the new gap is read. The voided id would only redirect there.
  return afterCreate("cashCount", count);
}

export const voidCashCountEntry = voidEntry(
  "cashbook.count.void.failed",
  managerForAction,
  (input, user) => voidCashCount(input.id, input.reason, user),
);
