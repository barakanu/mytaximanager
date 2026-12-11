import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { TRIAL_DAYS } from "@mtm/domain";
import { Stamp } from "@/components/navigation/app-navigation";
import { BuildFooter } from "@/components/layout/build-footer";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { supportContact } from "@/lib/platform-contact";
import { PublicNav } from "@/features/marketing/public-nav";

/**
 * The frame of the public pages: the name and the way in at the top, the
 * terms, the help and the contact at the foot. One frame, so the landing,
 * the prices, the help and the terms read as one site.
 */
export async function PublicShell({ children }: { children: ReactNode }) {
  const t = await getTranslations("marketing");
  const app = await getTranslations("app");
  const support = await supportContact();
  return (
    <div className="bg-canvas text-ink flex min-h-dvh flex-col">
      <header className="border-line bg-surface-0 sticky top-0 z-10 border-b">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-4 py-3 md:px-8">
          <Link href="/" className="flex min-w-0 items-center gap-3" data-testid="public-home">
            <Stamp />
            <span className="truncate text-base font-semibold max-[360px]:hidden">
              {app("name")}
            </span>
          </Link>
          <nav aria-label={app("name")} className="ml-auto flex items-center gap-1 sm:gap-2">
            <PublicNav />
            <Link
              href="/sign-in"
              className={cn(buttonClass({ variant: "ghost", size: "sm" }), "whitespace-nowrap")}
            >
              {t("ctaSignIn")}
            </Link>
            <Link
              href="/signup"
              // The quiet one: the bright button of a public page is its own
              // body's, and the header is on every one of them.
              className={cn(buttonClass({ variant: "secondary", size: "sm" }), "whitespace-nowrap")}
              data-testid="header-signup"
            >
              {t("ctaStartShort", { days: TRIAL_DAYS })}
            </Link>
          </nav>
        </div>
      </header>

      <main id="content" className="flex-1">
        {children}
      </main>

      <footer className="border-line bg-surface-0 border-t">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3 md:px-8">
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-3 font-semibold">
              <Stamp />
              {app("name")}
            </p>
            <p className="text-ink-muted text-sm">{t("footerTagline")}</p>
          </div>
          <nav aria-label={t("footerProduct")} className="flex flex-col gap-2 text-sm">
            <p className="text-ink font-medium">{t("footerProduct")}</p>
            <Link
              href="/pricing"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("navPricing")}
            </Link>
            <Link
              href="/help"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("navHelp")}
            </Link>
            <Link
              href="/signup"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("ctaStart", { days: TRIAL_DAYS })}
            </Link>
            <Link
              href="/sign-in"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("ctaSignIn")}
            </Link>
          </nav>
          <nav aria-label={t("footerCompany")} className="flex flex-col gap-2 text-sm">
            <p className="text-ink font-medium">{t("footerCompany")}</p>
            <Link
              href="/terms"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("termsTitle")}
            </Link>
            <Link
              href="/privacy"
              className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
            >
              {t("privacyTitle")}
            </Link>
            {support.email ? (
              <a
                href={`mailto:${support.email}`}
                className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
              >
                {support.email}
              </a>
            ) : null}
            {support.whatsappHref ? (
              <a
                href={support.whatsappHref}
                className="text-ink-muted hover:text-ink inline-flex min-h-11 items-center"
              >
                {t("whatsappUs")}
              </a>
            ) : null}
          </nav>
        </div>
        <div className="pb-6">
          <BuildFooter placement="page" />
        </div>
      </footer>
    </div>
  );
}
