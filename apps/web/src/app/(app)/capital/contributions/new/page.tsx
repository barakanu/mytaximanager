import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { isCapitalPartner } from "@mtm/domain";
import { currentBusinessDay, listPartners, mayActFor } from "@mtm/services";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { requireUser } from "@/lib/session";
import { FormPage } from "@/components/layout/form-page";
import { ContributionForm } from "@/features/capital/contribution-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("contribution");
  return { title: t("newTitle") };
}

/**
 * Recording an apport, on a page of its own.
 *
 * A manager records for any partner; a partner records their own. Anyone
 * else — a manager on a fleet with no partner account yet — has nobody to
 * record for, and is sent back to the capital screen rather than shown an
 * empty select. Opened from getting started, the back link and a successful
 * save return there.
 */
export default async function NewContributionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const t = await getTranslations();
  const [partners, today, { foreignCurrency }, query] = await Promise.all([
    listPartners(user),
    currentBusinessDay(),
    loadFleetTerms(),
    searchParams,
  ]);
  const fromSetup = query.from === "setup";
  // The partners the writer would record an apport for: the services' rule.
  const selectable = partners.filter((partner) => mayActFor(user, partner.id));
  if (selectable.length === 0) redirect(fromSetup ? "/settings/setup" : "/capital");

  return (
    <FormPage
      title={t("contribution.newTitle")}
      back={{
        href: fromSetup ? "/settings/setup" : "/capital",
        screen: fromSetup ? t("settings.setupTitle") : t("nav.capital"),
      }}
    >
      <ContributionForm
        today={today}
        partners={selectable}
        defaultPartnerId={isCapitalPartner(user.role) ? user.id : undefined}
        foreignCurrency={foreignCurrency}
        fromSetup={fromSetup}
      />
    </FormPage>
  );
}
