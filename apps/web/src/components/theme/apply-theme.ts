import { THEME_STORAGE_KEY, type ThemePreference, themeAttribute, themeCookie } from "@/lib/theme";

/**
 * Puts a theme on the page now, and keeps it for the next request.
 *
 * The attribute changes the colours at once; the cookie is what the server
 * reads to write the same attribute into the next page's HTML; the stored copy
 * brings a page kept offline round to the choice. Browser-only.
 */
export function applyTheme(preference: ThemePreference): void {
  document.cookie = themeCookie(preference, window.location.protocol === "https:");
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage refused (private mode, quota): the cookie still carries it.
  }
  const attribute = themeAttribute(preference);
  if (attribute) document.documentElement.dataset.theme = attribute;
  else delete document.documentElement.dataset.theme;
}
