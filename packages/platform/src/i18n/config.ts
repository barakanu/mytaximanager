/**
 * Locale configuration.
 *
 * `LOCALES` is the only list of languages the app ships. Adding a language
 * means: one entry here and its native label in `LOCALE_LABELS`, one catalogue
 * under `messages/`, one loader in `catalogs.ts`, and a row in the database's
 * `locales` table. Typecheck and the catalogue tests refuse to pass until the
 * code agrees; `vitest run -u` in this package then writes the language's copy
 * for the last-resort error screen (`messages/error-boundary/`).
 *
 * The French catalogue is the source of truth for keys. User-facing copy never
 * lives in components — see `messages/fr.json`.
 */

export const LOCALES = ["fr", "en"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "fr";

/**
 * Language names in their own language. Not translated through the catalogues:
 * a language's name does not belong to another language.
 */
export const LOCALE_LABELS = {
  fr: "Français",
  en: "English",
} as const satisfies Record<Locale, string>;

/**
 * Cookie holding the reader's chosen locale. Not sensitive, readable by the UI.
 *
 * Unprefixed and readable by script on purpose: the last-resort error screen
 * reads it with no server to ask. A sibling host that sets it can change the
 * language and nothing else.
 */
export const LOCALE_COOKIE = "mtm_locale";

/**
 * Narrows an arbitrary string — typically a preference read from the database —
 * to a locale the application actually ships, falling back to the default.
 *
 * Without this, a stale or hand-edited preference would resolve to a catalogue
 * that does not exist and every message would come back as a raw key.
 */
export function toSupportedLocale(value: string | null | undefined): Locale {
  return isSupportedLocale(value) ? value : DEFAULT_LOCALE;
}

export function isSupportedLocale(value: string | undefined | null): value is Locale {
  return value != null && (LOCALES as readonly string[]).includes(value);
}

/**
 * The shipped language an `Accept-Language` header prefers most.
 *
 * Each tag weighs its `q` — 1 when it has none, 0 for "not this one" — and a
 * tie goes to the tag sent first. `en-GB` matches `en`. A weight that is not a
 * number between 0 and 1 leaves its tag out rather than guessing.
 */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  let best: { readonly locale: Locale; readonly weight: number } | null = null;
  for (const part of header.split(",")) {
    const [tag = "", ...parameters] = part.split(";").map((piece) => piece.trim());
    const base = tag.toLowerCase().split("-")[0];
    if (!isSupportedLocale(base)) continue;
    const q = parameters.find((parameter) => /^q\s*=/i.test(parameter));
    const weight = q === undefined ? 1 : Number(q.slice(q.indexOf("=") + 1).trim());
    if (!(weight > 0 && weight <= 1)) continue;
    if (best === null || weight > best.weight) best = { locale: base, weight };
  }
  return best?.locale ?? null;
}
