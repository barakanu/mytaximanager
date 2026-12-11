"use server";

import { updateActivityStart } from "@mtm/services";
import { activityStartSchema } from "@mtm/domain/validation";
import { isFormAnswer, managerForAction } from "@/lib/session";
import { type FormState, OK, failure, formRefusal, revalidateEverything } from "@/lib/form-action";
import { text } from "@/lib/form-fields";

/**
 * The business's first day, from Settings → Exploitation, with a reason. A day
 * after a recorded fact, or after today, is refused by the writer on its field.
 */
export async function saveActivityStart(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managerForAction();
  if (isFormAnswer(actor)) return actor;
  const parsed = activityStartSchema.safeParse({
    activityStartsOn: text(formData, "activityStartsOn"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateActivityStart(parsed.data, actor);
  } catch (error) {
    return failure(error, "settings.activityStart.save.failed");
  }
  // Every calendar and every date field reads it.
  revalidateEverything();
  return OK;
}
