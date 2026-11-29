"use client";

import { useEffect } from "react";
import { THEME_STORAGE_KEY, parseThemePreference, themeAttribute } from "@/lib/theme";
import { applyTheme } from "./apply-theme";

/**
 * Brings a page that was not rendered for this device's choice round to it.
 *
 * The server writes the theme from the cookie, which covers every page it
 * renders. What it cannot cover is the day's page kept by the service worker
 * for offline use, rendered before the choice was changed, or a cookie cleared
 * while the stored copy survived. Renders nothing; does nothing when the page
 * already agrees.
 */
export function ThemeSync() {
  useEffect(() => {
    let stored: string | null;
    try {
      stored = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      return;
    }
    if (stored === null) return;
    const preference = parseThemePreference(stored);
    if (themeAttribute(preference) !== document.documentElement.dataset.theme) {
      applyTheme(preference);
    }
  }, []);
  return null;
}
