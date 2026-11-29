import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePlatformOperator } from "@/lib/session";
import { Stamp } from "@/components/navigation/app-navigation";
import { ToastProvider } from "@/components/ui/toast";
import { TextLink } from "@/components/ui/text-link";
import { AdminNav } from "@/features/platform/admin-nav";
import { StepUpProvider } from "@/features/identity/use-step-up-factors";

/**
 * The operator's console: every fleet the platform serves, what each says it
 * paid, and the acts that open or close their writing. Outside the fleet's
 * shell on purpose — the operator works across fleets, not inside one — and
 * a page that does not exist for anyone else.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  return (
    <ToastProvider>
      <StepUpProvider factors={{ passkey: operator.hasPasskey, totp: operator.hasTotp }}>
        <div className="bg-canvas text-ink min-h-dvh">
          <header className="border-line bg-surface-0 border-b">
            <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 md:px-8">
              <Link href="/admin" className="flex min-h-11 items-center gap-3">
                <Stamp />
                <span className="text-base font-semibold">{t("title")}</span>
              </Link>
              {/* On a phone the console's name and the way back share the
                  first line, and the screens scroll on a line of their own. */}
              <div className="min-w-0 max-md:order-last max-md:basis-full">
                <AdminNav />
              </div>
              <TextLink href="/today" tone="quiet" standalone className="ml-auto text-sm">
                {t("backToBooks")}
              </TextLink>
            </div>
          </header>
          <main id="content" className="px-4 pt-6 pb-16 md:px-8 md:pt-8">
            {children}
          </main>
        </div>
      </StepUpProvider>
    </ToastProvider>
  );
}
