import { getTranslations } from "next-intl/server";
import { Change } from "@/components/domain/change";
import { CurrencyName, Money } from "@/components/domain/money";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { COMPARED_WITH_KEYS, comparedWithKey, inclusiveDaySpan, periodQuery } from "@/lib/period";
import { hrefWith, withHash } from "@/lib/routes";
import { RESULT_BRIDGE } from "./result-bridge";
import { ResultAdjustments, negated } from "@/features/reporting/result-lines";
import { type DashboardWindow, loadSummary } from "../load-summary";

/**
 * What the period earned, spent and kept, as a cash book adds it up: the
 * takings, the expenses, and the result under the line drawn above a sum.
 *
 * Every amount exact, the change against the period just before beside each,
 * and what "before" means said once, under the sum — this month so far
 * against "the previous period" was read as against the whole of last month.
 * Three tiles wrote each figure compacted and then exactly, with a sentence of
 * comparison under each.
 */
export async function DashboardPeriod({ view }: { view: DashboardWindow }) {
  const t = await getTranslations();
  const { figures, previous } = await loadSummary(view);
  const query = periodQuery(view.period);
  const compared = comparedWithKey(view.period);
  const days = inclusiveDaySpan(view.period.from, view.period.to);
  const footnote =
    compared === null
      ? undefined
      : compared === COMPARED_WITH_KEYS.window
        ? t(compared, { days })
        : t(compared);
  const changes = previous !== null && previous !== undefined;

  return (
    <Tally
      head={{
        label: t("common.period"),
        amount: <CurrencyName />,
        ...(changes ? { change: t("dashboard.changeColumn") } : {}),
      }}
      caption={t("dashboard.title")}
      footnote={changes ? footnote : undefined}
    >
      <TallyBody>
        <TallyRow
          testId="dashboard-revenue"
          label={t("dashboard.periodRevenue")}
          href={hrefWith("/performance", query)}
          amount={<Money amount={figures.revenue} bare />}
          withChange={changes}
          change={<Change current={figures.revenue} before={previous?.revenue} good="up" />}
        />
        <TallyRow
          testId="dashboard-expenses"
          label={t("dashboard.periodExpenses")}
          href={hrefWith("/expenses", query)}
          help={t("dashboard.periodExpensesHelp")}
          // Written as what it takes off, so the column adds up to the result.
          amount={<Money amount={negated(figures.expenses)} bare />}
          withChange={changes}
          change={<Change current={figures.expenses} before={previous?.expenses} good="down" />}
        />
        <ResultAdjustments
          writtenOff={figures.writtenOff}
          collectedArrears={figures.collectedArrears}
          withChange={changes}
          testIds={{
            writtenOff: "dashboard-result-written-off",
            collectedArrears: "dashboard-collected-arrears-hint",
          }}
        />
      </TallyBody>
      <TallyTotal
        testId="dashboard-result"
        label={t("dashboard.periodResult")}
        href={withHash(hrefWith("/dashboard", query), RESULT_BRIDGE)}
        help={t("dashboard.periodResultHelp")}
        amount={<Money amount={figures.result} bare />}
        tone={figures.result < 0 ? "critical" : figures.result > 0 ? "positive" : "default"}
        withChange={changes}
        change={<Change current={figures.result} before={previous?.result} good="up" crossesZero />}
      />
    </Tally>
  );
}
