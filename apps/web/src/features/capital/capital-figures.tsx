import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type CapitalSummary } from "@mtm/domain";
import { CurrencyName, Money, Percent } from "@/components/domain/money";
import { SectionHeader } from "@/components/ui/page";
import { Tally, TallyBody, TallyRow, TallyTotal } from "@/components/ui/tally";
import { returnTone } from "@/lib/quality";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The capital as two sums.
 *
 * What the fleet is worth, line by line down to the net worth: the
 * motorcycles at their value, the cash, what the drivers owe it, less what it
 * owes. Then what the partners put in, what has been paid back to them, what
 * the fleet earned meanwhile, and the return those make. Two cards of
 * compacted tiles held the same eight figures with nothing to say which of
 * them added up to which.
 */
export async function CapitalFigures({ summary }: { summary: CapitalSummary }) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const head = { label: t("capital.title"), amount: <CurrencyName /> };

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      <section className="flex flex-col gap-3">
        <SectionHeader title={t("capital.worth")} help={t("capital.netWorthHelp")} />
        <Tally head={head}>
          <TallyBody>
            <TallyRow
              label={t("capital.fleetValue")}
              help={t("capital.fleetValueHelp")}
              amount={<Money amount={summary.fleetValue} bare />}
            />
            <TallyRow
              label={t("capital.cashOnHand")}
              amount={<Money amount={summary.cashOnHand} bare />}
              tone={summary.cashOnHand < 0 ? "critical" : "default"}
            />
            <TallyRow
              label={t("debts.receivable")}
              help={t("debts.receivableHelp")}
              amount={<Money amount={summary.outstandingAdvances} bare />}
            />
            <TallyRow
              label={t("debts.owed")}
              amount={
                <Money
                  amount={summary.outstandingDebts === 0 ? 0 : -summary.outstandingDebts}
                  bare
                />
              }
            />
          </TallyBody>
          <TallyTotal
            label={t("capital.netWorth")}
            amount={<Money amount={summary.netWorth} bare />}
            tone={summary.netWorth < 0 ? "critical" : "default"}
          />
        </Tally>
      </section>

      <section className="flex flex-col gap-3">
        <SectionHeader title={t("capital.putIn")} />
        <Tally head={head}>
          <TallyBody>
            <TallyRow
              label={t("capital.contributed")}
              amount={<Money amount={summary.contributedCapital} bare />}
            />
            <TallyRow
              label={t("capital.distributed")}
              help={t("capital.distributedHelp")}
              amount={<Money amount={summary.distributedCapital} bare />}
            />
            <TallyRow
              label={t("capital.operatingResult")}
              help={t("capital.operatingResultHelp")}
              amount={<Money amount={summary.operatingResult} bare />}
              tone={summary.operatingResult >= 0 ? "positive" : "critical"}
            />
          </TallyBody>
          <TallyTotal
            label={t("capital.returnRate")}
            help={t("capital.returnRateHelp")}
            note={
              <span data-testid="return-amounts">
                {t("capital.returnAmounts", {
                  held: money.exact(summary.netWorth + summary.distributedCapital),
                  contributed: money.exact(summary.contributedCapital),
                })}
              </span>
            }
            amount={<Percent value={summary.gainRate} signed />}
            tone={returnTone(summary.gainRate)}
          />
        </Tally>
      </section>
    </div>
  );
}
