"use server";

import { updateExpenseDetails, voidExpense } from "@mtm/services";
import { expenseDetailsInputSchema } from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import {
  type FormState,
  OK,
  failure,
  formRefusal,
  revalidateEverything,
  voidEntry,
} from "@/lib/form-action";
import { text } from "@/lib/form-fields";

/**
 * Server actions for expenses.
 *
 * Recording one and correcting its figures go through the offline queue
 * (`/api/sync`); what is left here is the details added later, and a void.
 */

export async function completeExpenseDetails(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = expenseDetailsInputSchema.safeParse({
    id: text(formData, "id"),
    supplier: text(formData, "supplier"),
    description: text(formData, "description"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateExpenseDetails(parsed.data, user);
  } catch (error) {
    return failure(error, "expense.details.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidExpenseEntry = voidEntry("expense.void.failed", managerForAction, (input, user) =>
  voidExpense(input.id, input.reason, user),
);
