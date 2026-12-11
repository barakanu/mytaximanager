import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { MonthStatement } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { Icon } from "@/components/ui/icon";
import { SectionHeader } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow } from "@/components/ui/tally";
import { TextLink } from "@/components/ui/text-link";
import { monthQuery } from "@/lib/period";
import { hrefWith } from "@/lib/routes";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { ExpenseBars } from "@/features/reporting/result-lines";

/**
 * What the month spent, by category, and where the money stands at its end:
 * the cash at either end of the month, what was set aside, the fleet's
 * value, what the partners put in and took out, and what is owed both ways
 * — lines of a book, each exact, where eight compacted tiles stood.
 */
export async function StatementMoney({
  statement,
  today,
  asOf,
  closingLabel,
}: {
  statement: MonthStatement;
  today: BusinessDay;
  asOf: string;
  closingLabel: string;
}) {
  const [t, format, locale, { currency }] = await Promise.all([
    getTranslations(),
    getFormatter(),
    getLocale(),
    loadFleetTerms(),
  ]);
  const money = reportFormatter({ locale, currency, format, t });
  const { expenses, cash, capital, debts } = statement;
  const query = monthQuery(statement.month, today);

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      {expenses.byCategory.length > 0 || expenses.acquisitions > 0 ? (
        <section className="flex flex-col gap-3">
          <SectionHeader
            title={t("week.expensesByCategory")}
            action={
              <TextLink
                href={hrefWith("/expenses", query)}
                standalone
                className="gap-1 print:hidden"
                data-testid="statement-expenses-link"
              >
                {t("statement.seeExpenses")}
                <Icon name="chevronRight" size="1em" />
              </TextLink>
            }
          />
          <ExpenseBars
            rows={expenses.byCategory}
            hrefOf={(category) => hrefWith("/expenses", { ...query, category })}
          />
          {expenses.acquisitions > 0 ? (
            <p className="border-line flex items-baseline justify-between gap-4 border-t pt-3 text-sm">
              <span className="text-ink-muted">{t("statement.acquisitions")}</span>
              <span className="text-ink font-semibold tabular-nums">
                <Money amount={expenses.acquisitions} />
              </span>
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionHeader title={t("statement.cashAndCapital")} description={asOf} />
        <Tally head={{ label: t("statement.cashAndCapital"), amount: <CurrencyName /> }}>
          <TallyBody>
            <TallyRow
              label={t("statement.openingCash")}
              amount={<Money amount={cash.opening.total} bare />}
            />
            <TallyRow
              testId="statement-cash"
              label={closingLabel}
              note={t("dashboard.cashSplit", {
                cash: money.exact(cash.closing.cash),
                fund: money.exact(cash.closing.maintenanceFund),
              })}
              amount={<Money amount={cash.closing.total} bare />}
            />
            <TallyRow
              label={t("week.maintenanceSetAside")}
              help={t("week.maintenanceHelp")}
              amount={<Money amount={statement.maintenanceSetAside} bare />}
            />
            <TallyRow
              label={t("capital.fleetValue")}
              help={t("capital.fleetValueHelp")}
              amount={<Money amount={capital.fleetValue} bare />}
            />
            <TallyRow
              label={t("statement.contributions")}
              amount={<Money amount={capital.contributions} bare />}
            />
            <TallyRow
              label={t("statement.payouts")}
              amount={<Money amount={capital.payouts} bare />}
            />
            {/* In the ink of every other line. A debt is in the alert's ink
                where it is late — the debts screen, the overview — and the
                month knows only what is owed, not when it falls due: amber
                here said "late" of every debt, on time or not. */}
            <TallyRow label={t("debts.owed")} amount={<Money amount={debts.supplier} bare />} />
            <TallyRow
              label={t("debts.receivable")}
              help={t("debts.receivableHelp")}
              amount={<Money amount={debts.advances} bare />}
            />
          </TallyBody>
        </Tally>
      </section>
    </div>
  );
}
