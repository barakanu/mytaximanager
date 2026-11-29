"use server";

import { sendOwnEmailVerification } from "@mtm/services";
import { type FormState, OK, failure } from "@/lib/form-action";
import { isFormAnswer, userForAction } from "@/lib/session";

/** Sends another proof link to the signed-in account's address. */
export async function resendEmailVerification(
  _previous: FormState,
  _formData: FormData,
): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  try {
    await sendOwnEmailVerification(user);
  } catch (error) {
    return failure(error, "auth.emailVerify.resend.failed");
  }
  return OK;
}
