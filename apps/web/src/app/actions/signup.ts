"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signupSchema } from "@mtm/domain/validation";
import { signupFleet } from "@mtm/services";
import { localeFromAcceptLanguage, toSupportedLocale } from "@mtm/platform/i18n";
import { writeLocaleCookie } from "@/i18n/cookie";
import { clientAddressOf } from "@/lib/client-address";
import { type FormState, failure, formRefusal } from "@/lib/form-action";
import { raw, text } from "@/lib/form-fields";
import { openSession } from "@/lib/session";

/** Opens a fleet on trial and its manager's account, then signs them in. */
export async function signup(_previous: FormState, formData: FormData): Promise<FormState> {
  if (formData.get("acceptTerms") !== "1") {
    return { errorKey: "marketing.signupAcceptRequired" };
  }
  const parsed = signupSchema.safeParse({
    fleetName: text(formData, "fleetName"),
    name: text(formData, "name"),
    username: text(formData, "username"),
    email: text(formData, "email"),
    password: raw(formData, "password"),
    timeZone: text(formData, "timeZone"),
    currencyCode: text(formData, "currencyCode"),
    contactPhone: text(formData, "contactPhone"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  const requestHeaders = await headers();
  const locale = toSupportedLocale(
    localeFromAcceptLanguage(requestHeaders.get("accept-language")) ?? undefined,
  );
  try {
    const { userId, fleetId } = await signupFleet({
      ...parsed.data,
      locale,
      clientAddress: clientAddressOf(requestHeaders),
    });
    await openSession(userId, {
      userAgent: requestHeaders.get("user-agent"),
      fleetId,
      connection: { kind: "SIGN_IN", ipAddress: clientAddressOf(requestHeaders) },
    });
    await writeLocaleCookie(locale);
  } catch (error) {
    return failure(error, "auth.signup.failed");
  }
  // Getting started first: empty Today before a motorcycle is not the promise.
  redirect("/settings/setup");
}
