import type { MetadataRoute } from "next";
import { DEFAULT_LOCALE, createTranslator } from "@mtm/platform/i18n";
import { THEME_COLOR } from "@/lib/theme";

/**
 * What an installed copy calls itself and looks like on a home screen.
 *
 * Without `icons` a browser falls back to a screenshot of the page or to its
 * own generic glyph, which is what the application shipped with — awkward for
 * something whose whole point is being installed on a phone. The maskable
 * variant keeps the mark inside the safe circle Android crops to; the plain one
 * keeps its own rounded-tag square everywhere else.
 *
 * Written in the default locale, from the catalogue. A browser fetches the
 * manifest without the reader's cookies and keeps it for as long as the app is
 * installed, so there is no reader to ask; the fleet's own language is the one
 * answer that is right for the people installing it. Built once, with no
 * request-time API, so Next serves it as a static file.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await createTranslator(DEFAULT_LOCALE, "app");
  return {
    // A fixed identity, so a change of `start_url` later is an update to the
    // installed copy rather than a second application beside it; and a scope,
    // so a link out of the application opens the browser, not a bare window.
    id: "/",
    scope: "/",
    name: t("name"),
    // The initials of the brand, not a word in any language.
    short_name: "MTM",
    description: t("tagline"),
    start_url: "/",
    display: "standalone",
    // The splash screen behind the first paint. Fetched without cookies and
    // kept for as long as the application stays installed, the manifest cannot
    // follow the theme a device chose in the settings, so one palette has to
    // stand for both. The light one: it is what the application is for
    // outdoors, where it is opened, and what a phone in daylight renders with
    // no choice made. A phone set to dark sees one light frame before the
    // page's own colours, which `generateViewport` sets per scheme.
    background_color: THEME_COLOR.light,
    theme_color: THEME_COLOR.light,
    lang: DEFAULT_LOCALE,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // A long press on the icon offers the one screen a manager opens every
    // evening.
    shortcuts: [
      {
        name: t("todayShortcut"),
        url: "/today",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
