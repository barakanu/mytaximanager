import "server-only";

import { cookies } from "next/headers";
import { LOCALE_COOKIE, type Locale, isSupportedLocale } from "@mtm/platform/i18n";
import { cookieIsSecure } from "@/lib/session";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function readLocaleCookie(): Promise<Locale | null> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isSupportedLocale(value) ? value : null;
}

/**
 * Mirrors the signed-in user's locale onto the browser so the sign-in page
 * and the next anonymous visit stay in the same language. The database remains
 * the source of truth while a session is open.
 */
export async function writeLocaleCookie(locale: Locale): Promise<void> {
  (await cookies()).set(LOCALE_COOKIE, locale, {
    httpOnly: false,
    sameSite: "lax",
    secure: cookieIsSecure(),
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
}
