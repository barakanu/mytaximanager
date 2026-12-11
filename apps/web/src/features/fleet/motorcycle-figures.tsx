import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import {
  type BusinessDay,
  type PlannedStandDownReason,
  StandDownReason,
  isMemberOf,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { motorcycleFigures } from "@mtm/services";
import { PeriodPicker } from "@/components/layout/period-picker";
import { CurrencyName, Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardFooter, CardHeader } from "@/components/ui/card";
import { HelpTip } from "@/components/ui/help-tip";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { cn } from "@/lib/cn";
import { TextLink } from "@/components/ui/text-link";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { periodQuery, type Period } from "@/lib/period";
import { targetTone } from "@/lib/quality";
import { reportFormatter } from "@/lib/report-format";
import { hrefWith, motorcycleHref, performanceHref } from "@/lib/routes";

/**
 * A motorcycle's own figures, over a period of its own.
 *
 * The page said what the motorcycle is and sent the reader to two reports to
 * learn how it did. The figures are here now, for the period in the page's
 * URL (the month by default): what it brought in against its target, how its
 * days went — worked, off the road and why, lost, the driver's own — what it
 * cost and the direct margin that leaves. The links carry the same period to
 * its expenses and its days on the performance screen, and the manager is
 * offered the expense to record for it.
 */
export async function MotorcycleFiguresCard({
  motorcycleId,
  period,
  today,
  canManage,
}: {
  motorcycleId: string;
  period: Period;
  today: BusinessDay;
  canManage: boolean;
}) {
  const [t, format, locale, figures] = await Promise.all([
    getTranslations(),
    getFormatter(),
    getLocale(),
    motorcycleFigures(motorcycleId, period.from, period.to),
  ]);
  const { currency, settings } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const { performance } = figures;
  const query = periodQuery(period);
  const days = (count: number) => t("common.day", { count });
  const takingsTone = targetTone(performance.adjustedRate, settings);

  return (
    <Card data-testid="motorcycle-figures" id="figures" className="scroll-mt-20">
      <CardHeader
        title={t("motorcycle.figures")}
        help={t("motorcycle.figuresHelp")}
        level={2}
        action={<PeriodPicker path={motorcycleHref(motorcycleId)} period={period} today={today} />}
      />
      <CardBody className="flex flex-col gap-5">
        {/* What it brought in and what it cost, down to its margin: launch
            costs are its purchase's, listed apart and not taken off. */}
        <Tally head={{ label: t("motorcycle.figures"), amount: <CurrencyName /> }}>
          <TallyBody>
            <TallyRow
              label={t("performance.actual")}
              note={
                performance.adjustedRate === null
                  ? undefined
                  : t("statement.targetAndRate", {
                      target: money.exact(performance.adjustedTarget),
                      rate: money.percent(performance.adjustedRate),
                    })
              }
              amount={
                <span data-testid="motorcycle-figures-takings">
                  <Money amount={performance.actual} bare />
                </span>
              }
              tone={takingsTone === "positive" ? "default" : takingsTone}
            />
            <TallyRow
              label={t("expense.many")}
              amount={<Money amount={figures.expenses === 0 ? 0 : -figures.expenses} bare />}
            />
          </TallyBody>
          <TallyTotal
            label={t("profitability.operatingResult")}
            help={t("profitability.operatingResultHelp")}
            note={
              figures.launchCosts > 0
                ? t("motorcycle.launchCostsApart", { amount: money.exact(figures.launchCosts) })
                : undefined
            }
            amount={
              <span data-testid="motorcycle-figures-margin">
                <Money amount={figures.directMargin} bare />
              </span>
            }
            tone={figures.directMargin < 0 ? "critical" : "default"}
          />
        </Tally>

        {/* Its days, in the four ways a day goes, and the driver's own. */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          <DayCount label={t("performance.dayWorked")} days={performance.daysWorked} />
          <DayCount
            label={t("performance.dayStoodDown")}
            days={performance.plannedStandDownDays}
            testId="motorcycle-figures-stood-down"
            note={
              performance.plannedStandDownsByReason.length > 0 ? (
                <Joined
                  parts={performance.plannedStandDownsByReason.map((entry) =>
                    t("motorcycle.standDownByReason", {
                      reason: standDownLabel(t, entry.reason),
                      days: days(entry.days),
                    }),
                  )}
                />
              ) : undefined
            }
          />
          <DayCount
            label={t("performance.dayLost")}
            days={performance.daysLost}
            tone={performance.daysLost > 0 ? "text-warning" : undefined}
          />
          {performance.unrecordedDays > 0 ? (
            <DayCount
              label={t("performance.dayUnrecorded")}
              days={performance.unrecordedDays}
              tone="text-warning"
            />
          ) : null}
          <DayCount
            label={t("motorcycle.driverDays")}
            days={figures.driverDays}
            help={t("motorcycle.driverDaysHelp")}
          />
        </dl>
      </CardBody>
      <CardFooter className="flex flex-wrap items-center gap-x-6 gap-y-1 py-2">
        <TextLink
          href={hrefWith("/expenses", { ...query, motorcycle: motorcycleId })}
          standalone
          data-testid="motorcycle-expenses-link"
        >
          {t("motorcycle.seeExpenses")}
        </TextLink>
        <TextLink
          href={performanceHref(motorcycleId, query)}
          standalone
          data-testid="motorcycle-days-link"
        >
          {t("motorcycle.seeDays")}
        </TextLink>
        {canManage ? (
          <ButtonLink
            href={hrefWith("/expenses/new", { motorcycle: motorcycleId })}
            icon="plus"
            // Opposite the links where they share a line; sent under them on
            // a phone, it starts at the margin as they do.
            className="sm:ml-auto"
            data-testid="motorcycle-new-expense"
          >
            {t("expense.newTitle")}
          </ButtonLink>
        ) : null}
      </CardFooter>
    </Card>
  );
}

/** A planned stand-down's reason: a declared immobilisation's, or one typed on a day. */
/** A count of days, its label beside it and what it is made of under it. */
function DayCount({
  label,
  days,
  note,
  help,
  tone,
  testId,
}: {
  label: string;
  days: number;
  note?: React.ReactNode;
  help?: string;
  tone?: string | undefined;
  testId?: string;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex items-baseline gap-2">
        <dt className="text-ink-muted min-w-0">
          {label}
          {help ? <HelpTip>{help}</HelpTip> : null}
        </dt>
        <dd
          className={cn("text-ink ml-auto font-semibold tabular-nums", tone)}
          data-testid={testId}
        >
          {days}
        </dd>
      </div>
      {note ? <p className="text-ink-faint text-xs">{note}</p> : null}
    </div>
  );
}

function standDownLabel(
  t: Awaited<ReturnType<typeof getTranslations<never>>>,
  reason: PlannedStandDownReason,
): string {
  return isMemberOf(StandDownReason, reason)
    ? enumLabel(t, "standDownReason", reason)
    : enumLabel(t, "shortfallReason", reason);
}
