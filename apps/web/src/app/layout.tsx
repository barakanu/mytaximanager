import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { FleetTermsProvider } from "@/components/domain/fleet-terms-provider";
import { IconSprite } from "@/components/ui/icon-sprite";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { ThemeSync } from "@/components/theme/theme-sync";
import { THEME_COLOR, THEME_COOKIE, parseThemePreference, themeAttribute } from "@/lib/theme";
import { clientMessages } from "@/i18n/client-namespaces";
import { fontClassName } from "./fonts";
import "./globals.css";

/**
 * Every page is served on request — it reads the session, the reader's
 * language and the fleet's stored terms — and no page is a document a build
 * could finish: one the build rendered would carry no nonce, and its scripts
 * would not run. Said once, here,
 * for every route under this layout, rather than left to what the routes
 * happen to read: without it `next build` still tries each route statically,
 * renders this layout once per route against a database no build has, logs a
 * failed read of the terms and of the settings for each, and keeps none of
 * it. The two documents that are built once, the icon and the manifest, do
 * not pass through this layout.
 */
export const dynamic = "force-dynamic";

/** The theme this device chose, from its cookie; "system" when it chose none. */
async function themePreference() {
  return parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
}

export async function generateViewport(): Promise<Viewport> {
  const preference = await themePreference();
  return {
    // The browser's own bars take the page's colour: the chosen palette's, or
    // whichever the system asks for.
    themeColor:
      preference === "system"
        ? [
            { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
            { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
          ]
        : THEME_COLOR[preference],
    width: "device-width",
    initialScale: 1,
    // The page runs under the phone's own bars, so `env(safe-area-inset-*)`
    // is a real inset and the bottom navigation can clear the home indicator.
    // Without it every inset is zero and the padding written for it inert.
    viewportFit: "cover",
    // The application is installed and used one-handed; a pinch-zoom that
    // shifts the layout under a thumb costs more than it gives. Scaling is
    // still allowed — refusing it outright locks out anyone who needs it.
    maximumScale: 5,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return {
    title: t("name"),
    description: t("tagline"),
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: t("name") },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [locale, messages, fleet] = await Promise.all([
    getLocale(),
    getMessages(),
    loadFleetTerms(),
  ]);

  return (
    // The theme is in the HTML the server sends, not applied by a script
    // before paint: nothing to flash, and nothing for the CSP to allow.
    <html
      lang={locale}
      data-theme={themeAttribute(await themePreference())}
      className={fontClassName}
    >
      <body>
        <IconSprite />
        <ThemeSync />
        {/*
          Rendered from a Server Component, so next-intl fills the locale,
          the time zone and the formats from the request config. Passing them
          again would be a second place for them to be wrong, and a database
          read in the layout of every page. The messages are the exception:
          the browser receives the namespaces its components read, not the
          whole catalogue (`i18n/client-namespaces.ts`). The fleet's terms —
          its currency, its peg, what a manager tunes — are stored, and read
          once for the request (`loadFleetTerms`, which the request config
          reads too): the browser's components are handed them here.
        */}
        <NextIntlClientProvider messages={clientMessages(messages)}>
          <FleetTermsProvider terms={fleet}>{children}</FleetTermsProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
