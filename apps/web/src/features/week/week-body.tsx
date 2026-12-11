import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type BusinessDay, endOfWeek } from "@mtm/domain";
import type { WeekStatement } from "@mtm/services";
import { Change } from "@/components/domain/change";
import { CurrencyName, Money } from "@/components/domain/money";
import { between } from "@/components/domain/row-parts";
import { SectionHeader } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { TextLink } from "@/components/ui/text-link";
import { targetTone } from "@/lib/quality";
import { reportFormatter } from "@/lib/report-format";
import { hrefWith } from "@/lib/routes";
import { loadWeek } from "./load-week";
import { ExpenseBars, ResultAdjustments, negated } from "@/features/reporting/result-lines";
import { WeekGrid } from "./week-grid";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The week's sum first — what it took in against its target, what it cost,
 * what it kept — with the costs by category beside it on a desk, then the
 * grid that itemises the takings. The days still to record are the cells of the grid that say so,
 * and the day's screen lists them; the week does not list them a third time.
 */
export async function WeekBody({
  from,
  today,
  canWrite,
}: {
  from: BusinessDay;
  today: BusinessDay;
  canWrite: boolean;
}) {
  const week = await loadWeek(from, today);
  return (
    <>
      {/* The sum and what the week cost, side by side on a desk. */}
      <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-3">
          <WeekSum week={week} />
          <WeekCash week={week} />
        </div>
        <WeekExpenses week={week} />
      </div>
      <WeekGrid week={week} canWrite={canWrite} />
    </>
  );
}

/**
 * What the week took in, cost and kept, added up as a cash book adds it.
 *
 * Exact francs: a few thousand compacted to "2 k" and then repeated as
 * "exactly 2 000" said the same number twice. The takings' line says the
 * target and the rate under it, in the alert's ink when the week fell short;
 * the change against the week before is said once, under the sum. What the
 * week set aside for maintenance is not part of the result — it stayed in the
 * fleet's own fund — and is the line under it.
 */
async function WeekSum({ week }: { week: WeekStatement }) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency, settings } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const changes = week.previous !== null && week.previous !== undefined;
  const takingsTone = targetTone(week.adjustedRate, settings);

  return (
    <Tally
      head={{
        label: t("week.title"),
        amount: <CurrencyName />,
        ...(changes ? { change: t("dashboard.changeColumn") } : {}),
      }}
      footnote={changes ? t("dashboard.comparedWithWeek") : undefined}
    >
      <TallyBody>
        <TallyRow
          testId="week-takings"
          label={t("week.takings")}
          note={
            week.adjustedRate === null
              ? undefined
              : t("statement.targetAndRate", {
                  target: money.exact(week.adjustedTarget),
                  rate: money.percent(week.adjustedRate),
                })
          }
          amount={<Money amount={week.actual} bare />}
          tone={takingsTone === "positive" ? "default" : takingsTone}
          withChange={changes}
          change={<Change current={week.actual} before={week.previous?.actual} good="up" />}
        />
        <TallyRow
          testId="week-expenses"
          label={t("week.expenses")}
          amount={<Money amount={negated(week.expenses)} bare />}
          withChange={changes}
          change={<Change current={week.expenses} before={week.previous?.expenses} good="down" />}
        />
        <ResultAdjustments
          writtenOff={week.writtenOff}
          collectedArrears={week.collectedArrears}
          withChange={changes}
          testIds={{
            writtenOff: "week-written-off",
            collectedArrears: "week-collected-arrears",
          }}
        />
      </TallyBody>
      <TallyTotal
        testId="week-net"
        label={t("week.net")}
        help={t("dashboard.periodResultHelp")}
        note={t("week.setAsideLine", { amount: money.exact(week.maintenanceSetAside) })}
        amount={<Money amount={week.net} bare />}
        tone={week.net > 0 ? "positive" : week.net < 0 ? "critical" : "default"}
        withChange={changes}
        change={<Change current={week.net} before={week.previous?.net} good="up" crossesZero />}
      />
    </Tally>
  );
}

/**
 * Where the money stands at the end of the week the figures cover — a stock,
 * kept under the result rather than inside it, the same two figures the
 * copied message carries.
 */
async function WeekCash({ week }: { week: WeekStatement }) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const label =
    week.to === endOfWeek(week.from) ? t("week.closingCash") : t("dashboard.cashPosition");
  return (
    <p
      data-testid="week-cash"
      className="text-ink-muted flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm"
    >
      <span>
        {label}
        <span className="text-ink-faint">
          <span aria-hidden>{between(t("common.separator"))}</span>
          {t("dashboard.cashSplit", {
            cash: money.exact(week.cash.cash),
            fund: money.exact(week.cash.maintenanceFund),
          })}
        </span>
      </span>
      <span className="text-ink font-semibold tabular-nums">
        <Money amount={week.cash.total} bare />
      </span>
    </p>
  );
}

/** What the week cost, by category, each bar opening the expenses it adds up. */
async function WeekExpenses({ week }: { week: WeekStatement }) {
  const t = await getTranslations();
  // A breakdown with nothing to break down is not drawn: the sum above
  // already says the week cost nothing.
  if (week.expensesByCategory.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={t("week.expensesByCategory")}
        action={
          <TextLink
            href={hrefWith("/expenses", { from: week.from, to: week.to })}
            standalone
            data-testid="week-expenses-link"
          >
            {t("week.seeExpenses")}
          </TextLink>
        }
      />
      <ExpenseBars
        rows={week.expensesByCategory}
        hrefOf={(category) => hrefWith("/expenses", { from: week.from, to: week.to, category })}
      />
    </section>
  );
}
