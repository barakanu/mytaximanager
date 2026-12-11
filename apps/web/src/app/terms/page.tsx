import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MAX_MONTHS_PER_PAYMENT, TRIAL_DAYS } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { legalTextsAreTemplate, operatorLegalIdentity } from "@/lib/operator-legal";
import { Notice } from "@/components/ui/page";
import { PublicShell } from "@/features/marketing/public-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("terms");
  return { title: t("title") };
}

const SECTIONS: readonly { title: NamespaceKey<"terms">; body: NamespaceKey<"terms"> }[] = [
  { title: "objectTitle", body: "objectBody" },
  { title: "accountTitle", body: "accountBody" },
  { title: "trialTitle", body: "trialBody" },
  { title: "subscriptionTitle", body: "subscriptionBody" },
  { title: "paymentTitle", body: "paymentBody" },
  { title: "usageTitle", body: "usageBody" },
  { title: "dataTitle", body: "dataBody" },
  { title: "availabilityTitle", body: "availabilityBody" },
  { title: "liabilityTitle", body: "liabilityBody" },
  { title: "endTitle", body: "endBody" },
  { title: "changesTitle", body: "changesBody" },
];

/**
 * The terms of service: the template shipped with the software, and the
 * operator's identity as written in the console. Until the operator says it
 * had the text reviewed and adapted (`MTM_LEGAL_TEXTS_REVIEWED`), the page
 * opens on a notice that this is the template.
 */
export default async function TermsPage() {
  const t = await getTranslations("terms");
  const app = await getTranslations("app");
  const legal = await operatorLegalIdentity();
  const values = { app: app("name"), days: TRIAL_DAYS, maxMonths: MAX_MONTHS_PER_PAYMENT };
  return (
    <PublicShell>
      <article className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-12 md:px-8 md:py-16">
        <header className="flex flex-col gap-3">
          <h1 className="display text-ink text-xl text-balance">{t("title")}</h1>
          <p className="text-ink-muted">{t("intro", values)}</p>
          {legalTextsAreTemplate() ? (
            <Notice tone="warning" testId="legal-template-notice">
              {t("templateNotice")}
            </Notice>
          ) : null}
        </header>
        {SECTIONS.map((section) => (
          <section key={section.title} className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t(section.title)}</h2>
            <p className="text-ink-muted leading-relaxed whitespace-pre-line">
              {t(section.body, values)}
            </p>
          </section>
        ))}
        <section className="flex flex-col gap-2" data-testid="terms-operator">
          <h2 className="text-lg font-semibold">{t("operatorTitle")}</h2>
          <p className="text-ink-muted leading-relaxed">
            {legal.complete
              ? t("operatorBody", {
                  operator: legal.operator!,
                  email: legal.email!,
                  address: legal.address!,
                })
              : t("operatorPending", values)}
          </p>
        </section>
      </article>
    </PublicShell>
  );
}
