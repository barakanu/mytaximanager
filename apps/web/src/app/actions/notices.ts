"use server";

import { revalidatePath } from "next/cache";
import { idInputSchema } from "@mtm/domain/validation";
import { markAccountNoticeRead, markAllAccountNoticesRead } from "@mtm/services";
import { type FormState, OK, failure, formRefusal } from "@/lib/form-action";
import { text } from "@/lib/form-fields";
import { isFormAnswer, userForAction } from "@/lib/session";

/** Marks one notice of the signed-in account as read. */
export async function markNoticeRead(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await markAccountNoticeRead(user, parsed.data.id);
  } catch (error) {
    return failure(error, "notices.mark.failed");
  }
  revalidatePath("/notices", "layout");
  return OK;
}

/** Marks every unread notice of the signed-in account as read. */
export async function markNoticesRead(
  _previous: FormState,
  _formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  try {
    await markAllAccountNoticesRead(user);
  } catch (error) {
    return failure(error, "notices.mark.failed");
  }
  revalidatePath("/notices", "layout");
  return OK;
}
