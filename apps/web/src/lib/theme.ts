/**
 * The theme a device asked for.
 *
 * Kept in a cookie, so the server writes `data-theme` into the first byte of
 * HTML and nothing has to run before paint, and mirrored to
 * `localStorage`, so a copy of a page kept offline can be brought round to it.
 * No cookie means "as the system says", which the stylesheet decides alone.
 *
 * Shared by the root layout and the settings control; no server-only import.
 */

export const THEME_COOKIE = "mtm-theme";
export const THEME_STORAGE_KEY = "mtm.theme";

/**
 * Written as a union rather than derived from an array of the same three
 * words: nothing here iterates over them — `parseThemePreference` names the two
 * it accepts and the settings control lists its own options with their labels
 * and icons — so the array was a value that existed only to be a type.
 */
export type ThemePreference = "system" | "light" | "dark";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Anything unrecognised — a missing cookie, a hand-edited one — is the system's choice. */
export function parseThemePreference(value: string | null | undefined): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** The attribute `<html>` carries, or none when the system decides. */
export function themeAttribute(preference: ThemePreference): "light" | "dark" | undefined {
  return preference === "system" ? undefined : preference;
}

/** The browser's page colour for each palette: the manifest and the status bar. */
export const THEME_COLOR = { dark: "#201c15", light: "#f7f5ec" } as const;

/**
 * The `document.cookie` assignment that stores a preference, or clears it.
 *
 * Readable by the page on purpose: it holds a colour choice, and the page is
 * what writes it.
 */
export function themeCookie(preference: ThemePreference, secure: boolean): string {
  const attributes = ["Path=/", "SameSite=Lax", ...(secure ? ["Secure"] : [])];
  return preference === "system"
    ? [`${THEME_COOKIE}=`, "Max-Age=0", ...attributes].join("; ")
    : [`${THEME_COOKIE}=${preference}`, `Max-Age=${ONE_YEAR_SECONDS}`, ...attributes].join("; ");
}
