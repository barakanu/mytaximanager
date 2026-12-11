import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { currencyName, formatAxisValue } from "@/components/chart/axis-format";
import { TrendChart } from "@/components/chart/trend-chart";
import { TREND_WORDING, trendLabeller, trendPoints } from "@/components/chart/trend-points";
import { Percent } from "@/components/domain/money";
import { Card, CardBody } from "@/components/ui/card";
import { HelpTip } from "@/components/ui/help-tip";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/day";
import { periodQuery } from "@/lib/period";
import { targetTone } from "@/lib/quality";
import { hrefWith } from "@/lib/routes";
import { reportFormatter } from "@/lib/report-format";
import { type DashboardWindow, loadSummary } from "../load-summary";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { between } from "@/components/domain/row-parts";

/**
 * How the takings ran, bucket by bucket, against what the fleet could bring
 * in — with the one rate that sums it up and the fleet it was earned by, in
 * a line over the chart.
 *
 * The rate and the fleet's size were a card of their own beside the chart's
 * section, a large figure that the chart under it draws bar by
 * bar. Both lead to the performance screen, which takes the rate apart by
 * motorcycle and by driver.
 */
export async function DashboardTrend({ view }: { view: DashboardWindow }) {
  const t = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const summary = await loadSummary(view);
  const { currency, settings } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const axis = (amount: number) => formatAxisValue(amount, currency, locale);
  const { trend } = summary.performance;
  const points = trendPoints(
    trend,
    trendLabeller((day, name) => formatDay(format, day, name), t),
  );
  const wording = TREND_WORDING[trend.granularity];
  const title = t(wording.title);
  const rate = summary.performance.overall.adjustedRate;
  const tone = targetTone(rate, settings);
  const performance = hrefWith("/performance", periodQuery(view.period));

  return (
    <section className="flex flex-col gap-3" data-testid="dashboard-adjusted-rate">
      <SectionHeader
        title={title}
        action={
          <TextLink href={performance} standalone className="gap-1">
            {t("common.seeDetail")}
            <Icon name="chevronRight" size="1em" />
          </TextLink>
        }
      />
      {/* A `div`, not a `p`: the rate's explanation is a `details`, which a
          paragraph cannot hold — the parser closes the paragraph before it,
          and the page no longer matches what React drew. */}
      <div className="text-ink-muted flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span>
          {t("performance.adjustedRate")}
          <HelpTip>{t("dashboard.adjustedRateHelp")}</HelpTip>
        </span>
        <span
          className={cn(
            "text-base font-semibold tabular-nums",
            tone === "positive" && "text-positive",
            tone === "warning" && "text-warning",
            tone === "critical" && "text-critical",
            tone === "default" && "text-ink",
          )}
        >
          <Percent value={rate} />
        </span>
        {/* The fleet's line under the rate on a phone, where the two do not
            fit one line and the dot was left dangling at the end of the
            first; beside it, after the dot, from `sm` up — as the day's
            target and its count of motorcycles left. */}
        <span aria-hidden className="text-ink-faint hidden sm:inline">
          {t("common.separator")}
        </span>
        <span className="basis-full sm:basis-auto">
          {t("dashboard.fleetLine", { size: summary.fleetSize, active: summary.activeCount })}
          {summary.standingDownCount > 0 ? (
            <span data-testid="dashboard-at-garage">
              {between(t("common.separator"))}
              {t("dashboard.atGarage", { count: summary.standingDownCount })}
            </span>
          ) : null}
        </span>
      </div>
      <Card>
        <CardBody>
          {summary.performance.perMotorcycle.length === 0 ? (
            <EmptyState title={t("common.emptyState")} description={t("dashboard.noFleetYet")} />
          ) : (
            <TrendChart
              title={title}
              points={points}
              actualLabel={t("performance.actual")}
              targetLabel={t("performance.adjustedTarget")}
              currencyLabel={t("performance.amountsIn", {
                currency: currencyName(currency, locale),
              })}
              periodLabel={t(wording.column)}
              emptyLabel={t("performance.noTakingsYet")}
              formatValue={money.compact}
              formatAxis={axis}
            />
          )}
        </CardBody>
      </Card>
    </section>
  );
}
