import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type BusinessDay, endOfMonth } from "@mtm/domain";
import { Change } from "@/components/domain/change";
import { CurrencyName, Money } from "@/components/domain/money";
import { Notice } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { TextLink } from "@/components/ui/text-link";
import { dayHref } from "@/lib/routes";
import { formatDay } from "@/lib/day";
import { targetTone, type FigureTone } from "@/lib/quality";
import { reportFormatter } from "@/lib/report-format";
import { loadStatement } from "./load-statement";
import { ResultAdjustments, negated } from "@/features/reporting/result-lines";
import { StatementMoney } from "./statement-money";
import { StatementMotorcycles } from "./statement-motorcycles";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/** The month's four figures, then each motorcycle, then where the money went and stands. */
export async function StatementBody({ month, today }: { month: BusinessDay; today: BusinessDay }) {
  const [statement, t, format, locale] = await Promise.all([
    loadStatement(month, today),
    getTranslations(),
    getFormatter(),
    getLocale(),
  ]);
  const { takings, expenses } = statement;
  const { currency, settings } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  // A whole month against the whole month before; a month under way against
  // the same days of it. The wording says which; the figure is the report
  // formatter's, shared with the dashboard and the week.
  const wholeMonth = statement.to === endOfMonth(statement.month);
  const resultTone: FigureTone =
    statement.result > 0 ? "positive" : statement.result < 0 ? "critical" : "default";
  // The same line as under the overview's and the cash book's own figure.
  const takingsTone = targetTone(takings.adjustedRate, settings);
  const closingLabel = wholeMonth ? t("statement.closingCash") : t("dashboard.cashPosition");
  const asOf = t("statement.asOf", {
    date: formatDay(format, statement.to, "dayLong"),
  });

  const changes = statement.previous !== null && statement.previous !== undefined;
  const missing = statement.daysToRecord.reduce((sum, day) => sum + day.missing, 0);
  const oldest = statement.daysToRecord[0]?.day;

  return (
    <>
      {/* A month with days nobody recorded is an incomplete statement: said
          before its figures, once, with the way to the first of them. */}
      {oldest ? (
        <Notice tone="warning" testId="statement-days-to-record">
          {t("dashboard.completenessWarning", { count: missing })}{" "}
          <TextLink href={dayHref(oldest)} className="print:hidden">
            {t("statement.recordMissing")}
          </TextLink>
        </Notice>
      ) : null}

      <Tally
        head={{
          label: t("statement.title"),
          amount: <CurrencyName />,
          ...(changes ? { change: t("dashboard.changeColumn") } : {}),
        }}
        footnote={
          changes
            ? wholeMonth
              ? t("dashboard.comparedWithLastMonth")
              : t("dashboard.comparedWithMonth")
            : undefined
        }
      >
        <TallyBody>
          <TallyRow
            testId="statement-takings"
            label={t("statement.takings")}
            note={
              takings.adjustedRate === null
                ? undefined
                : t("statement.targetAndRate", {
                    target: money.exact(takings.adjustedTarget),
                    rate: money.percent(takings.adjustedRate),
                  })
            }
            amount={<Money amount={takings.actual} bare />}
            tone={takingsTone === "positive" ? "default" : takingsTone}
            withChange={changes}
            change={
              <Change current={takings.actual} before={statement.previous?.actual} good="up" />
            }
          />
          <TallyRow
            testId="statement-expenses"
            label={t("statement.expenses")}
            help={t("statement.expensesHelp")}
            amount={<Money amount={negated(expenses.total)} bare />}
            withChange={changes}
            change={
              <Change current={expenses.total} before={statement.previous?.expenses} good="down" />
            }
          />
          <ResultAdjustments
            writtenOff={statement.writtenOff}
            collectedArrears={statement.collectedArrears}
            withChange={changes}
            testIds={{
              writtenOff: "statement-written-off",
              collectedArrears: "statement-collected-arrears",
            }}
          />
        </TallyBody>
        <TallyTotal
          testId="statement-result"
          label={t("statement.result")}
          help={t("dashboard.periodResultHelp")}
          amount={<Money amount={statement.result} bare />}
          tone={resultTone}
          withChange={changes}
          change={
            <Change
              current={statement.result}
              before={statement.previous?.result}
              good="up"
              crossesZero
            />
          }
        />
      </Tally>

      <StatementMotorcycles statement={statement} asOf={asOf} />
      <StatementMoney statement={statement} today={today} asOf={asOf} closingLabel={closingLabel} />
    </>
  );
}
