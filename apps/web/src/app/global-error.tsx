"use client";

import { useEffect } from "react";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isSupportedLocale, type Locale } from "@mtm/platform/i18n";
import fr from "@mtm/platform/i18n/error-boundary/fr.json";
import en from "@mtm/platform/i18n/error-boundary/en.json";
import { log } from "@mtm/platform/observability";
import { ErrorScreen } from "@/components/layout/error-screen";
import { fontClassName } from "./fonts";
import "./globals.css";

const COPY = { fr, en } as const;

function localeFromDocument(): Locale {
  if (typeof document === "undefined") return DEFAULT_LOCALE;
  const match = new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`).exec(document.cookie);
  const value = match?.[1];
  return isSupportedLocale(value) ? value : DEFAULT_LOCALE;
}

/**
 * Last-resort boundary. Replaces the root layout, so it must define `html`
 * and `body` and cannot call `useTranslations` from a provider that no
 * longer exists. A tiny error-boundary catalogue (kept in sync with
 * `errors.*` by the i18n suite) supplies the five strings this screen needs
 * without shipping both full message trees. Its one argument, the digest, is
 * placed by hand: there is no formatter here either, and the message has a
 * single plain placeholder.
 *
 * Imports `globals.css` so the tokens and focus styles still apply when the
 * root layout is gone — without them the recovery screen was unstyled.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    log("error", "ui.global-error", { digest: error.digest ?? null });
  }, [error]);

  const locale = localeFromDocument();
  const messages = COPY[locale];

  return (
    <html lang={locale} className={fontClassName}>
      <body className="bg-surface-0 text-ink">
        <ErrorScreen
          title={messages.title}
          description={messages.INTERNAL}
          reference={
            error.digest ? messages.reference.replace("{digest}", error.digest) : undefined
          }
          actionLabel={messages.retry}
          onAction={reset}
          homeHref="/"
          homeLabel={messages.backHome}
        />
      </body>
    </html>
  );
}
