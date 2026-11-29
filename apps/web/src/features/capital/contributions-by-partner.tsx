import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { PartnerContribution } from "@mtm/services";
import { BarList } from "@/components/chart/bar-list";
import { SERIES } from "@/components/chart/tokens";
import { Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { accountName } from "@/lib/names";
import { partnerAnchor } from "@/lib/routes";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/** What each partner put in, their share of it, and what each has been paid out since. */
export async function ContributionsByPartner({
  partners,
}: {
  partners: readonly PartnerContribution[];
}) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });

  return (
    <Card>
      <CardHeader title={t("contribution.byPartner")} />
      <CardBody>
        <BarList
          colour={SERIES.recovered}
          emptyLabel={t("common.emptyState")}
          data={partners.map((partner) => ({
            key: partner.partnerId,
            // Where a partner named on another screen leads (`EntityLink`).
            anchor: partnerAnchor(partner.partnerId),
            label: accountName(partner.name, t),
            value: partner.amount,
            display: <Money amount={partner.amount} />,
            meta: (
              <Joined
                parts={[
                  partner.share === null
                    ? null
                    : t("contribution.share", { share: money.percent(partner.share) }),
                  // Motorcycles brought in count at their price, said apart:
                  // no transfer stands behind them.
                  partner.inKind > 0 ? (
                    <span data-testid="partner-in-kind">
                      {t("contribution.inKind", { amount: money.exact(partner.inKind) })}
                    </span>
                  ) : null,
                  partner.paidOut > 0 ? (
                    <span data-testid="partner-paid-out">
                      {t("payout.paidOutAmount", { amount: money.exact(partner.paidOut) })}
                    </span>
                  ) : null,
                ]}
              />
            ),
          }))}
        />
      </CardBody>
    </Card>
  );
}
