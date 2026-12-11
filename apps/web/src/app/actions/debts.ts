"use server";

import { updateDebtDetails, voidDebt, voidRepayment, writeOffAdvance } from "@mtm/services";
import { debtDetailsInputSchema, debtWriteOffInputSchema } from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { requireRecentPassword } from "@/lib/reauth";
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
 * Server actions for debts and their repayments.
 *
 * Recording one and correcting its figures go through the offline queue
 * (`/api/sync`); what is left here is done sitting down: the details a debt
 * was recorded without, a void, and the write-off of an advance.
 */

export async function completeDebtDetails(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = debtDetailsInputSchema.safeParse({
    id: text(formData, "id"),
    dueOn: text(formData, "dueOn"),
    description: text(formData, "description"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateDebtDetails(parsed.data, user);
  } catch (error) {
    return failure(error, "debt.details.failed");
  }
  revalidateEverything();
  return OK;
}

/**
 * Writes off an advance the driver will not bring back, saying why. No cash
 * moves, but a receivable leaves the capital on the strength of one tap: the
 * password is asked again (`requireRecentPassword`), once the input is valid.
 */
export async function writeOffDebtEntry(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = debtWriteOffInputSchema.safeParse({
    id: text(formData, "id"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  const unconfirmed = await requireRecentPassword(user, formData);
  if (unconfirmed) return unconfirmed;

  try {
    await writeOffAdvance(parsed.data, user);
  } catch (error) {
    return failure(error, "debt.writeOff.failed");
  }
  revalidateEverything();
  return OK;
}

export const voidDebtEntry = voidEntry("debt.void.failed", managerForAction, (input, user) =>
  voidDebt(input.id, input.reason, user),
);

export const voidRepaymentEntry = voidEntry(
  "debt.repayment.void.failed",
  managerForAction,
  (input, user) => voidRepayment(input.id, input.reason, user),
);
