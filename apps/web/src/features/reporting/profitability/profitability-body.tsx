import { getLocale, getTranslations } from "next-intl/server";
import { type BusinessDay, fleetRecovery, type MotorcycleProfitability } from "@mtm/domain";
import { profitabilityReport } from "@mtm/services";
import { currencyName } from "@/components/chart/axis-format";
import { Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { RateCell } from "@/components/domain/rate-cell";
import { FigureTable } from "@/components/ui/figure-table";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { recoveryTone } from "@/lib/quality";
import { motorcycleHref } from "@/lib/routes";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { FleetHeadline } from "./fleet-headline";
import { RecoveryBadge } from "./recovery-badge";

/**
 * What each motorcycle has paid back of its launch, the one furthest from it
 * first, as one table: what it cost to put on the road, what it brought in
 * and cost to run, what that has paid back, what is left, and the share with
 * its bar. On a phone the share, what was paid back and what is left; a desk
 * shows the sum each comes from. Six cards of eight labelled figures could
 * not be read against each other.
 */
export async function ProfitabilityBody({ asOf }: { asOf: BusinessDay }) {
  const [report, t, locale, { currency }] = await Promise.all([
    profitabilityReport(asOf),
    getTranslations(),
    getLocale(),
    loadFleetTerms(),
  ]);

  const ranked = [...report].sort((a, b) => (a.recoveryRate ?? 0) - (b.recoveryRate ?? 0));

  if (ranked.length === 0) {
    return (
      <EmptyState title={t("common.emptyState")} description={t("profitability.nothingYetHelp")} />
    );
  }

  const fleet = fleetRecovery(ranked);
  const sum = (pick: (entry: MotorcycleProfitability) => number) =>
    ranked.reduce((total, entry) => total + pick(entry), 0);
  // What motorcycles on the road before the books had already paid back: a
  // column on the desk only when one of them brought some, so that what was
  // brought in less what it cost adds up to what was paid back.
  const beforeBooks = sum((entry) => entry.recoveredBeforeBooks);

  return (
    <>
      <FleetHeadline report={ranked} />
      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t("performance.perMotorcycle")}
          help={t("profitability.recoveryHelp")}
          description={t("performance.amountsIn", { currency: currencyName(currency, locale) })}
        />
        <FigureTable
          caption={t("profitability.title")}
          rowHeaderLabel={t("motorcycle.one")}
          rowTestId={(entry) => `profitability-${entry.motorcycle.number}`}
          rowHeader={(entry) => (
            <TextLink
              id={`motorcycle-${entry.motorcycle.id}`}
              href={motorcycleHref(entry.motorcycle.id)}
              tone="quiet"
              className="inline-flex min-h-11 scroll-mt-20 items-center gap-2 no-underline"
            >
              <Plate number={entry.motorcycle.number} size="sm" />
              <span className="text-ink-faint hidden text-xs sm:inline">
                {entry.motorcycle.make}
              </span>
            </TextLink>
          )}
          rowNote={(entry) => <RecoveryBadge entry={entry} />}
          columns={[
            {
              key: "launch",
              header: t("profitability.launchColumn"),
              wide: true,
              cell: (entry) => <Money amount={entry.launchInvestment} bare />,
            },
            ...(beforeBooks > 0
              ? [
                  {
                    key: "beforeBooks",
                    header: t("profitability.beforeBooksColumn"),
                    wide: true,
                    cell: (entry: MotorcycleProfitability) => (
                      <Money amount={entry.recoveredBeforeBooks} bare />
                    ),
                  },
                ]
              : []),
            {
              key: "revenue",
              header: t("profitability.revenueColumn"),
              wide: true,
              cell: (entry) => <Money amount={entry.cumulativeRevenue} bare />,
            },
            {
              key: "costs",
              header: t("profitability.costsColumn"),
              wide: true,
              cell: (entry) => <Money amount={entry.operatingCosts} bare />,
            },
            {
              key: "recovered",
              header: t("profitability.recoveredColumn"),
              cell: (entry) => (
                <span className={entry.operatingResult < 0 ? "text-critical" : undefined}>
                  <Money amount={entry.launchInvestment - entry.remainingToRecover} bare />
                </span>
              ),
            },
            {
              key: "remaining",
              header: t("profitability.remainingColumn"),
              cell: (entry) => <Money amount={entry.remainingToRecover} bare />,
            },
            {
              key: "rate",
              header: t("profitability.shareColumn"),
              cell: (entry) => (
                <RateCell
                  rate={entry.recoveryRate === null ? null : Math.max(0, entry.recoveryRate)}
                  tone={recoveryTone(entry.recoveryRate)}
                />
              ),
            },
          ]}
          rows={ranked}
          rowKey={(entry) => entry.motorcycle.id}
          total={{
            label: t("common.total"),
            cells: {
              launch: <Money amount={fleet.investment} bare />,
              beforeBooks: <Money amount={beforeBooks} bare />,
              revenue: <Money amount={sum((entry) => entry.cumulativeRevenue)} bare />,
              costs: <Money amount={sum((entry) => entry.operatingCosts)} bare />,
              recovered: <Money amount={fleet.recovered} bare />,
              remaining: <Money amount={sum((entry) => entry.remainingToRecover)} bare />,
              rate: <RateCell rate={fleet.rate} tone={recoveryTone(fleet.rate)} />,
            },
          }}
        />
      </section>
    </>
  );
}
