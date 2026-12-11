import { getTranslations } from "next-intl/server";
import type { MonthStatement, StatementMotorcycle } from "@mtm/services";
import { CurrencyName, Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { RateCell } from "@/components/domain/rate-cell";
import { FigureTable, type FigureColumn } from "@/components/ui/figure-table";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { targetTone } from "@/lib/quality";
import { motorcycleHref } from "@/lib/routes";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The month motorcycle by motorcycle, as a table at every width: the days it
 * worked of those it could, what it brought in against its target, and the
 * rate with its bar, so the one that fell short is the short bar. The target
 * itself is a desk's column; on a phone the rate says it.
 */
export async function StatementMotorcycles({
  statement,
  asOf,
}: {
  statement: MonthStatement;
  asOf: string;
}) {
  const t = await getTranslations();
  const { settings } = await loadFleetTerms();
  const { takings } = statement;

  const columns: readonly FigureColumn<StatementMotorcycle>[] = [
    {
      key: "days",
      header: t("statement.daysColumn"),
      cell: (row) => t("week.daysOf", { worked: row.daysWorked, operable: row.operableDays }),
    },
    {
      key: "actual",
      header: <CurrencyName />,
      cell: (row) => <Money amount={row.actual} bare />,
    },
    {
      key: "target",
      header: t("performance.adjustedTarget"),
      wide: true,
      cell: (row) => <Money amount={row.adjustedTarget} bare />,
    },
    {
      key: "rate",
      header: t("performance.adjustedRate"),
      cell: (row) => (
        <RateCell rate={row.adjustedRate} tone={targetTone(row.adjustedRate, settings)} />
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title={t("performance.perMotorcycle")} description={asOf} />
      {statement.perMotorcycle.length === 0 ? (
        <EmptyState title={t("common.emptyState")} description={t("statement.noFleet")} />
      ) : (
        <FigureTable
          caption={t("statement.tableCaption")}
          rowHeaderLabel={t("motorcycle.one")}
          rowHeader={(row) => (
            <TextLink
              href={motorcycleHref(row.motorcycle.id)}
              tone="quiet"
              className="inline-flex min-h-11 items-center gap-2 no-underline"
            >
              <Plate number={row.motorcycle.number} size="sm" />
              <span className="text-ink-faint hidden text-xs sm:inline">{row.motorcycle.make}</span>
            </TextLink>
          )}
          columns={columns}
          rows={statement.perMotorcycle}
          rowKey={(row) => row.motorcycle.id}
          total={{
            label: t("common.total"),
            cells: {
              days: t("week.daysOf", {
                worked: takings.daysWorked,
                operable: takings.operableDays,
              }),
              actual: <Money amount={takings.actual} bare />,
              target: <Money amount={takings.adjustedTarget} bare />,
              rate: (
                <RateCell
                  rate={takings.adjustedRate}
                  tone={targetTone(takings.adjustedRate, settings)}
                />
              ),
            },
          }}
        />
      )}
    </section>
  );
}
