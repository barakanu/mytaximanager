import { getTranslations } from "next-intl/server";
import { resultBreakdown } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { Icon } from "@/components/ui/icon";
import { SectionHeader } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { TextLink } from "@/components/ui/text-link";
import { hrefWith } from "@/lib/routes";
import { negated } from "@/features/reporting/result-lines";
import type { DashboardWindow } from "../load-summary";

/** Where the result tile's link lands. */
export const RESULT_BRIDGE = "result-bridge";

/**
 * Where the period's result comes from: what the motorcycles earned over what
 * they cost, less what no motorcycle carries, as lines added down to the
 * result the tally above it closes on. The same sum the capital's operating
 * result makes since the start, which is why it leads to profitability.
 */
export async function DashboardResultBridge({ view }: { view: DashboardWindow }) {
  const [t, breakdown] = await Promise.all([
    getTranslations(),
    resultBreakdown(view.period.from, view.period.to),
  ]);

  return (
    <section
      className="flex scroll-mt-20 flex-col gap-3"
      data-testid="dashboard-result-bridge"
      id={RESULT_BRIDGE}
    >
      <SectionHeader
        title={t("dashboard.resultBridge")}
        help={t("dashboard.resultBridgeHelp")}
        action={
          <TextLink
            href={hrefWith("/profitability", { asOf: view.period.to })}
            standalone
            className="gap-1"
          >
            {t("dashboard.openProfitability")}
            <Icon name="chevronRight" size="1em" />
          </TextLink>
        }
      />
      <Tally head={{ label: t("common.period"), amount: <CurrencyName /> }}>
        <TallyBody>
          <TallyRow
            label={t("dashboard.directMargin")}
            amount={<Money amount={breakdown.directMargin} bare />}
          />
          <TallyRow
            label={t("dashboard.fleetCosts")}
            help={t("dashboard.fleetCostsHelp")}
            amount={<Money amount={negated(breakdown.fleetCosts)} bare />}
          />
          {breakdown.launchCosts > 0 ? (
            <TallyRow
              label={t("dashboard.launchCosts")}
              help={t("dashboard.launchCostsHelp")}
              amount={<Money amount={negated(breakdown.launchCosts)} bare />}
            />
          ) : null}
          {breakdown.collectedArrears > 0 ? (
            <TallyRow
              testId="dashboard-collected-arrears"
              label={t("dashboard.collectedArrears")}
              help={t("dashboard.collectedArrearsHelp")}
              amount={<Money amount={breakdown.collectedArrears} bare />}
            />
          ) : null}
          {breakdown.writtenOff > 0 ? (
            <TallyRow
              testId="dashboard-written-off"
              label={t("dashboard.writtenOff")}
              help={t("dashboard.writtenOffHelp")}
              amount={<Money amount={negated(breakdown.writtenOff)} bare />}
            />
          ) : null}
        </TallyBody>
        <TallyTotal
          label={t("dashboard.periodResult")}
          amount={<Money amount={breakdown.result} bare />}
          tone={breakdown.result < 0 ? "critical" : "default"}
        />
      </Tally>
    </section>
  );
}
