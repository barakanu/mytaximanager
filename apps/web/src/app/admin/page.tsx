import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { type ReadinessGap, formatMoney, readinessGaps } from "@mtm/domain";
import {
  ENDING_SOON_DAYS,
  RECENT_SIGNUP_DAYS,
  platformActivation,
  platformOverview,
  platformProfile,
} from "@mtm/services";
import type { NamespaceKey } from "@mtm/platform/i18n";
import { requirePlatformOperator } from "@/lib/session";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { OverviewFigures } from "@/features/platform/overview-figures";
import { FleetRows } from "@/features/platform/fleet-rows";
import { PaymentRows } from "@/features/platform/payment-rows";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("title") };
}

/** What each gap is called in the readiness notice. */
const GAP_LABELS: Record<ReadinessGap, NamespaceKey<"admin">> = {
  payment: "readinessPayment",
  support: "readinessSupport",
  legal: "readinessLegal",
  notify: "readinessNotify",
};

/**
 * What needs the operator today: what fleets cannot yet find on the
 * platform's pages, payments to confirm, trials and paid periods about to
 * end, the fleets that opened this month, and what came in.
 */
export default async function AdminOverviewPage() {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const locale = await getLocale();
  const [overview, activation, profile] = await Promise.all([
    platformOverview(operator.id),
    platformActivation(operator.id),
    platformProfile(),
  ]);
  const gaps = readinessGaps(profile);
  const collected =
    overview.collectedThisMonth.length === 0
      ? formatMoney(0, { code: "XOF", minorUnitExponent: 0 }, locale)
      : overview.collectedThisMonth
          .map(({ currencyCode, amount }) =>
            formatMoney(amount, { code: currencyCode, minorUnitExponent: 0 }, locale),
          )
          .join(" + ");

  return (
    <Page>
      <PageHeader title={t("overviewTitle")} description={t("overviewLead")} />

      {gaps.length > 0 ? (
        <Notice tone="warning" testId="platform-readiness">
          <span className="flex flex-col gap-2">
            <span className="font-medium">{t("readinessTitle")}</span>
            <span>{t("readinessLead")}</span>
            <ul className="list-disc pl-5">
              {gaps.map((gap) => (
                <li key={gap}>{t(GAP_LABELS[gap])}</li>
              ))}
            </ul>
            <TextLink href="/admin/profile" standalone>
              {t("readinessOpen")}
            </TextLink>
          </span>
        </Notice>
      ) : null}

      <OverviewFigures overview={overview} activation={activation} collected={collected} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("declaredTitle")}</h2>
        <PaymentRows
          payments={overview.declared}
          label={t("declaredTitle")}
          empty={t("declaredEmpty")}
          testId="declared-payments"
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">
          {t("endingSoonTitle", { days: ENDING_SOON_DAYS })}
        </h2>
        <FleetRows
          fleets={overview.endingSoon}
          label={t("endingSoonTitle", { days: ENDING_SOON_DAYS })}
          empty={t("endingSoonEmpty")}
          testId="ending-soon"
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("recentTitle", { days: RECENT_SIGNUP_DAYS })}</h2>
        <FleetRows
          fleets={overview.recentSignups}
          label={t("recentTitle", { days: RECENT_SIGNUP_DAYS })}
          empty={t("recentEmpty")}
          testId="recent-signups"
        />
      </section>
    </Page>
  );
}
