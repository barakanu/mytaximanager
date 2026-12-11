"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { passwordResetRequestSchema, passwordResetSchema } from "@mtm/domain/validation";
import { completePasswordReset, requestPasswordReset } from "@mtm/services";
import { clientAddressOf } from "@/lib/client-address";
import { type FormState, OK, failure, formRefusal } from "@/lib/form-action";
import { raw, text } from "@/lib/form-fields";

/**
 * A forgotten password: a link asked for, then a new password chosen through
 * it. Neither needs a session; both are throttled by the services.
 */

/** Sends the link when the identifier names an account with an address; says the same either way. */
export async function askPasswordReset(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = passwordResetRequestSchema.safeParse({ identifier: text(formData, "identifier") });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await requestPasswordReset(parsed.data.identifier, {
      clientAddress: clientAddressOf(await headers()),
    });
  } catch (error) {
    return failure(error, "auth.reset.request.failed");
  }
  return OK;
}

/** Sets the new password, then sends the person to sign in with it. */
export async function chooseNewPassword(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = passwordResetSchema.safeParse({
    token: text(formData, "token"),
    password: raw(formData, "password"),
  });
  if (!parsed.success) return formRefusal(parsed.error);
  try {
    await completePasswordReset(parsed.data.token, parsed.data.password);
  } catch (error) {
    return failure(error, "auth.reset.complete.failed");
  }
  redirect("/sign-in?notice=passwordReset");
}
