import { getTranslations } from "next-intl/server";
import { type BusinessDay } from "@mtm/domain";
import { driverPerformance } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { RateCell } from "@/components/domain/rate-cell";
import { EntityLink } from "@/components/ui/entity-link";
import { FigureTable } from "@/components/ui/figure-table";
import { Icon } from "@/components/ui/icon";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { targetTone } from "@/lib/quality";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The days each driver handed over, against their target, one row each —
 * the days worked, what they brought in, the days with nothing, and the rate
 * with its bar. A driver who still owes an advance says so under their name,
 * in the alert's ink. A card per driver, with four labelled figures in each,
 * was a screen of cards that could not be read against each other.
 */
export async function DriverPerformanceList({ from, to }: { from: BusinessDay; to: BusinessDay }) {
  const [rows, t] = await Promise.all([driverPerformance(from, to), getTranslations()]);
  const { settings } = await loadFleetTerms();

  return (
    <section className="flex flex-col gap-3" data-testid="driver-performance">
      <SectionHeader title={t("driverPerformance.title")} help={t("driverPerformance.help")} />
      {rows.length === 0 ? (
        <EmptyState compact title={t("driverPerformance.empty")} />
      ) : (
        <FigureTable
          caption={t("driverPerformance.title")}
          rowHeaderLabel={t("driver.one")}
          rowHeader={(row) => (
            <span
              id={`driver-${row.driver.id}`}
              className="block scroll-mt-20"
              data-testid={`driver-performance-${row.driver.id}`}
            >
              <span className="text-ink block font-medium">
                <EntityLink
                  entity={{ kind: "driver", id: row.driver.id, name: row.driver.name }}
                  tone="quiet"
                />
              </span>
              {row.advances ? (
                <span className="text-warning mt-1 flex items-center gap-1 text-xs">
                  <Icon name="alert" size="1em" />
                  <Money amount={row.advances.outstanding} />
                </span>
              ) : null}
            </span>
          )}
          columns={[
            {
              key: "days",
              header: t("performance.daysColumn"),
              cell: (row) => row.daysWorked,
            },
            {
              key: "actual",
              header: <CurrencyName />,
              cell: (row) => <Money amount={row.actual} bare />,
            },
            {
              key: "without",
              header: t("driverPerformance.daysWithoutTakings"),
              wide: true,
              cell: (row) => (
                <span title={t("driverPerformance.absences", { count: row.absences })}>
                  {row.daysWithoutTakings}
                </span>
              ),
            },
            {
              key: "rate",
              header: t("performance.adjustedRate"),
              cell: (row) => (
                <RateCell rate={row.adjustedRate} tone={targetTone(row.adjustedRate, settings)} />
              ),
            },
          ]}
          rows={rows}
          rowKey={(row) => row.driver.id}
        />
      )}
    </section>
  );
}
