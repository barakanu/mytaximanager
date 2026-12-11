import { getRequestConfig } from "next-intl/server";
import { headers } from "next/headers";
import {
  DATE_TIME_FORMATS,
  loadMessages,
  localeFromAcceptLanguage,
  toSupportedLocale,
  type Locale,
} from "@mtm/platform/i18n";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { readSignedInSession } from "@/lib/session";
import { readLocaleCookie } from "./cookie";

/**
 * Resolves the locale for the current request.
 *
 * There is no locale segment in the URL: prefixed routes would split every
 * link for no gain. While a session is open the database is the source of
 * truth (`User.locale`). Otherwise the cookie, then the browser's
 * `Accept-Language`, then the fleet's default language — a setting
 * (`FleetSettings.defaultLocale`), and the catalogue's own if that is not one
 * the application ships.
 */
async function resolveLocale(defaultLocale: string): Promise<Locale> {
  // Any session, including one that must choose a password first: the screen
  // that asks for it should be in the holder's language.
  const user = await readSignedInSession();
  if (user) return toSupportedLocale(user.locale);

  const fromCookie = await readLocaleCookie();
  if (fromCookie) return fromCookie;

  return (
    localeFromAcceptLanguage((await headers()).get("accept-language")) ??
    toSupportedLocale(defaultLocale)
  );
}

export default getRequestConfig(async () => {
  // Read (and so bound) before terms and settings: this runs before the app
  // layout, and under RLS those rows are invisible until `app.fleet_id` is set.
  await readSignedInSession();

  // Read, and adopted for the components that cannot wait, before any
  // translation or format of this request resolves (`lib/fleet-terms.ts`).
  const fleet = await loadFleetTerms();
  const locale = await resolveLocale(fleet.settings.defaultLocale);

  return {
    locale,
    messages: await loadMessages(locale),
    // The fleet's own clock, for every format that does not name a zone
    // itself. The `instant*` entries of the table deliberately do not, so a
    // timestamp reads as the fleet saw it and not as the reader's browser
    // would have.
    timeZone: fleet.timeZone,
    formats: { dateTime: DATE_TIME_FORMATS },
    now: new Date(),
  };
});
