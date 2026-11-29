"use server";

import { productFeedbackSchema } from "@mtm/domain/validation";
import { submitProductFeedback } from "@mtm/services";
import { type FormState, OK, failure, formRefusal } from "@/lib/form-action";
import { text } from "@/lib/form-fields";
import { isFormAnswer, managerForAction } from "@/lib/session";

/** Records a manager's note and tells the operator. */
export async function sendProductFeedback(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = productFeedbackSchema.safeParse({ body: text(formData, "body") });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await submitProductFeedback(user, parsed.data.body);
  } catch (error) {
    return failure(error, "feedback.send.failed");
  }
  return OK;
}
