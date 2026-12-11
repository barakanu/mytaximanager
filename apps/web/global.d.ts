import type { DateTimeFormats, Locale } from "@mtm/platform/i18n";
import type messages from "@mtm/platform/i18n/messages/fr.json";
// The route table `typedRoutes` generates (`next typegen`, which `typecheck`
// and the gate run first), imported the way next-env.d.ts imports its sibling. Without it
// the table is outside the program — the tsconfig excludes `.next` — and every
// href type-checked as a plain string: a link to a page that does not exist
// compiled.
import "./.next/types/link.d.ts";

/**
 * Makes translation keys and date formats type-safe.
 *
 * The French catalogue is the reference: any key used in the code that it does
 * not declare is a compile error, and any catalogue added later must cover the
 * same keys. Missing translations surface at build time, never as a raw key
 * shown to a user.
 *
 * `Formats` does the same for the shapes a date is written in: with the table
 * declared here, `format.dateTime(day, "dayFull")` is checked exactly as a
 * message key is, and a name nobody wrote down does not compile.
 */
declare module "next-intl" {
  interface AppConfig {
    Messages: typeof messages;
    Locale: Locale;
    Formats: { dateTime: DateTimeFormats };
  }
}
