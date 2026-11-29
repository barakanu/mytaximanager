import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isFleetManager, partnerPosition } from "@mtm/domain";
import {
  capitalReport,
  contributionPolicy,
  contributionsByPartner,
  currentBusinessDay,
  fleetBillingView,
  listContributions,
  listPartners,
  listPayouts,
} from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Money } from "@/components/domain/money";
import { ButtonLink } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/ui/page";
import { Stat } from "@/components/ui/stat";
import { capitalLists, shown } from "@/features/capital/capital-lists";
import { CapitalFigures } from "@/features/capital/capital-figures";
import { ContributionsByPartner } from "@/features/capital/contributions-by-partner";
import { ContributionsSection } from "@/features/capital/contributions-section";
import { MyPosition } from "@/features/capital/my-position";
import { PayoutsSection } from "@/features/capital/payouts-section";
import { ExportMenu } from "@/features/reporting/export-links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("capital");
  return { title: t("title") };
}

/**
 * The capital: what was put in, what it has become, and what came back out.
 *
 * One figure leads. A partner reads their own share of the net worth; a
 * manager reads the fleet's net worth. Under it, two cards say the same
 * thing in the order a partner asks it — what was put in and what it has
 * become, what came out and what is still owed. Recording an apport is the
 * screen's one primary action and has a page of its own; a distribution is
 * recorded from its own list. Every apport and every distribution is a row
 * that opens the record, where it is documented, corrected or cancelled.
 */
export default async function CapitalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const t = await getTranslations();
  const lists = capitalLists(await searchParams);
  const isManager = isFleetManager(user.role);

  const today = await currentBusinessDay();
  const [summary, byPartner, contributionRows, partners, payoutRows, billing] = await Promise.all([
    capitalReport(today),
    contributionsByPartner(),
    listContributions({ limit: lists.limit("contributions"), includeVoided: true }),
    listPartners(user),
    listPayouts({ limit: lists.limit("payouts"), includeVoided: true }),
    fleetBillingView(user.fleetId),
  ]);

  // Who may record an apport and where the reader's own position goes are the
  // services' (`contributionPolicy`), by the rules the writers enforce.
  // Writing also needs an open subscription.
  const policy = contributionPolicy(user, partners, byPartner);
  const writingOpen = billing?.mayWrite ?? false;
  const mayContribute = policy.mayContribute && writingOpen;
  const mayPayOut = isManager && writingOpen;
  const mine = byPartner.find((partner) => partner.partnerId === user.id);
  const position =
    policy.ownPosition === "NONE"
      ? null
      : partnerPosition({
          contributed: mine?.amount ?? 0,
          totalContributed: summary.contributedCapital,
          paidOut: mine?.paidOut ?? 0,
          netWorth: summary.netWorth,
        });

  return (
    <Page>
      <PageHeader
        place="/capital"
        title={t("capital.title")}
        actions={
          <>
            {mayContribute ? (
              <ButtonLink
                href="/capital/contributions/new"
                variant="primary"
                icon="plus"
                data-testid="new-contribution"
              >
                {t("contribution.addTitle")}
              </ButtonLink>
            ) : null}
            <ExportMenu datasets={["contributions", "payouts"]} />
          </>
        }
      />

      {position && policy.ownPosition === "LEAD" ? (
        <MyPosition position={position} lead />
      ) : (
        <Stat
          emphasis
          label={t("capital.netWorth")}
          value={<Money amount={summary.netWorth} />}
          help={t("capital.netWorthHelp")}
          tone={summary.netWorth < 0 ? "critical" : "default"}
        />
      )}

      <CapitalFigures summary={summary} />

      {position && policy.ownPosition === "AFTER" ? <MyPosition position={position} /> : null}

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <ContributionsByPartner partners={byPartner} />
        <PayoutsSection
          payouts={shown(payoutRows, lists.every("payouts"))}
          lists={lists}
          isManager={mayPayOut}
        />
      </div>

      <ContributionsSection
        contributions={shown(contributionRows, lists.every("contributions"))}
        lists={lists}
      />
    </Page>
  );
}
