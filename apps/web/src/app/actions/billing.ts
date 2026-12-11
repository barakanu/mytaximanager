"use server";

import { revalidatePath } from "next/cache";
import { paymentDeclarationSchema } from "@mtm/domain/validation";
import { declarePayment, withdrawDeclaredPayment } from "@mtm/services";
import { type FormState, OK, failure, formRefusal } from "@/lib/form-action";
import { amounts, integer, text } from "@/lib/form-fields";
import { isFormAnswer, managerForAction } from "@/lib/session";

/** Payments to the platform are whole CFA francs, whatever the fleet's books hold. */
const FRANCS = { operating: { code: "XOF", minorUnitExponent: 0 }, foreign: null } as const;

/**
 * "We paid": a manager tells the platform, which confirms once the money is
 * seen. Open whatever the fleet's state — above all once writing has closed.
 */
export async function declareSubscriptionPayment(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const read = await amounts(formData, { amount: "operating" }, FRANCS);
  if ("refusal" in read) return read.refusal;
  const parsed = paymentDeclarationSchema.safeParse({
    method: text(formData, "method"),
    amount: read.values.amount,
    months: integer(formData, "months"),
    paidOn: text(formData, "paidOn"),
    payerReference: text(formData, "payerReference"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await declarePayment(actor, parsed.data);
  } catch (error) {
    return failure(error, "billing.payment.declare.failed");
  }
  revalidatePath("/billing");
  return OK;
}

/** Takes back a declaration the operator has not confirmed or rejected yet. */
export async function withdrawSubscriptionPayment(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const id = text(formData, "id");
  if (!id) return { errorKey: "common.requiredField", params: { field: "id" } };
  try {
    await withdrawDeclaredPayment(actor, id);
  } catch (error) {
    return failure(error, "billing.payment.withdraw.failed");
  }
  revalidatePath("/billing");
  return OK;
}
