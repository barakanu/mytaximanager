import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type Account, type AccountBalances } from "@mtm/domain";
import type { CashflowTotals } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { CurrencyName, Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { SectionHeader } from "@/components/ui/page";
import { Stat } from "@/components/ui/stat";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/** What one account holds in a set of balances, or both when none is chosen. */
export function accountBalance(balances: AccountBalances, account: Account | undefined): number {
  return account === "CASH"
    ? balances.cash
    : account === "MAINTENANCE_FUND"
      ? balances.maintenanceFund
      : balances.total;
}

/**
 * The cash book's two answers: what the accounts hold now, drawn large with
 * the split between them, and how the period on screen moved them — the
 * balance it opened on, what came in, what went out, and the balance it
 * closed on under the line drawn above a sum, as a book adds a page up. Four tiles in a
 * card wrote the same four figures with nothing to show they make a sum.
 */
export async function CashbookStatement({
  current,
  opening,
  closing,
  flows,
  account,
  range,
}: {
  current: AccountBalances;
  opening: AccountBalances;
  closing: AccountBalances;
  flows: CashflowTotals;
  account: Account | undefined;
  range: string;
}) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const openingBalance = accountBalance(opening, account);
  const closingBalance = accountBalance(closing, account);

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
      <Stat
        data-testid="balance-today"
        emphasis
        label={t("cashbook.balanceToday")}
        value={<Money amount={current.total} />}
        hint={t("dashboard.cashSplit", {
          cash: money.exact(current.cash),
          fund: money.exact(current.maintenanceFund),
        })}
        help={t("cashbook.balanceTodayHelp")}
        tone={current.total < 0 ? "critical" : "default"}
      />
      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t("cashbook.statement")}
          description={joinParts(t("common.separator"), [
            range,
            account ? enumLabel(t, "account", account) : null,
          ])}
        />
        <Tally head={{ label: t("cashbook.statement"), amount: <CurrencyName /> }}>
          <TallyBody>
            <TallyRow
              label={t("cashbook.openingBalance")}
              help={t("cashbook.openingBalanceHelp")}
              amount={<Money amount={openingBalance} bare />}
              tone={openingBalance < 0 ? "critical" : "default"}
            />
            <TallyRow
              label={t("cashbook.moneyIn")}
              amount={<Money amount={flows.moneyIn} bare signed />}
            />
            <TallyRow
              label={t("cashbook.moneyOut")}
              amount={<Money amount={flows.moneyOut === 0 ? 0 : -flows.moneyOut} bare signed />}
            />
          </TallyBody>
          <TallyTotal
            label={t("cashbook.closingBalance")}
            note={
              <>
                {t("common.labelled", { label: t("cashbook.netMovement") })}{" "}
                <Money amount={flows.net} signed />
              </>
            }
            amount={<Money amount={closingBalance} bare />}
            tone={closingBalance < 0 ? "critical" : "default"}
          />
        </Tally>
      </section>
    </div>
  );
}
