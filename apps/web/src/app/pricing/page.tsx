import Link from "next/link";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TRIAL_DAYS } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Faq } from "@/features/marketing/faq";
import { PlanTable } from "@/features/marketing/plan-table";
import { PublicShell } from "@/features/marketing/public-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing");
  return { title: t("pricingTitle"), description: t("pricingLead", { days: TRIAL_DAYS }) };
}

const INCLUDED: readonly NamespaceKey<"marketing">[] = [
  "included1",
  "included2",
  "included3",
  "included4",
  "included5",
  "included6",
  "included7",
];

/** The questions about prices, in the order a visitor asks them. */
const FAQ_ITEMS: readonly { q: NamespaceKey<"faq">; a: NamespaceKey<"faq"> }[] = [
  { q: "sizeChangeQ", a: "sizeChangeA" },
  { q: "afterTrialQ", a: "afterTrialA" },
  { q: "payQ", a: "payA" },
  { q: "renewQ", a: "renewA" },
  { q: "stopQ", a: "stopA" },
  { q: "receiptQ", a: "receiptA" },
];

/** The prices: one row per plan by the size of the fleet, everything included in each, and how to pay. */
export default async function PricingPage() {
  const t = await getTranslations("marketing");
  return (
    <PublicShell>
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-12 md:px-8 md:py-16">
        <div className="flex max-w-2xl flex-col gap-3">
          <h1 className="display text-ink text-xl text-balance">{t("pricingTitle")}</h1>
          <p className="text-ink-muted">{t("pricingLead", { days: TRIAL_DAYS })}</p>
        </div>
        <div className="flex flex-col gap-3">
          <PlanTable />
          <p className="text-ink-muted text-sm">{t("planYearNote")}</p>
        </div>

        <div className="grid gap-8 md:grid-cols-2">
          <section className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{t("includedTitle")}</h2>
            <ul className="flex flex-col gap-3">
              {INCLUDED.map((key) => (
                <li key={key} className="flex items-start gap-3">
                  <Icon name="check" size="1.1em" className="text-positive mt-0.5 shrink-0" />
                  <span className="text-ink-muted">{t(key)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">{t("payTitle")}</h2>
            <p className="text-ink-muted leading-relaxed">{t("payBody1")}</p>
            <p className="text-ink-muted leading-relaxed">{t("payBody2")}</p>
            <p className="text-ink-muted leading-relaxed">{t("payBody3")}</p>
          </section>
        </div>

        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t("pricingFaqTitle")}</h2>
          <Faq values={{ days: TRIAL_DAYS }} items={FAQ_ITEMS} />
        </section>

        <div className="flex flex-col items-start gap-3">
          <Link href="/signup" className={buttonClass({ variant: "primary", size: "lg" })}>
            {t("ctaStart", { days: TRIAL_DAYS })}
          </Link>
          <p className="text-ink-faint text-sm">{t("heroReassure")}</p>
        </div>
      </section>
    </PublicShell>
  );
}
