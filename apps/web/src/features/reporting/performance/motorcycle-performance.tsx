import type { Route } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import type { PerformanceReport, TakingsDay } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { CurrencyName, Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { RateCell } from "@/components/domain/rate-cell";
import { FigureTable } from "@/components/ui/figure-table";
import { EntityLink } from "@/components/ui/entity-link";
import { SectionHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { formatDay } from "@/lib/day";
import { targetTone } from "@/lib/quality";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

type MotorcyclePerformanceRow = PerformanceReport["perMotorcycle"][number];

/**
 * The motorcycles ranked, the one furthest from its target first, as one
 * table: the days it worked, what it brought in, what it fell short by, and
 * its rate with the bar that makes a column of rates a chart. A plate opens
 * that motorcycle's days one by one under the table — read here, against the
 * same period — and closes them again.
 */
export async function MotorcyclePerformanceTable({
  rows,
  selected,
  days,
  detailHref,
}: {
  rows: readonly MotorcyclePerformanceRow[];
  selected: string | null;
  days: readonly TakingsDay[];
  detailHref: (motorcycleId: string | null) => Route;
}) {
  const t = await getTranslations();
  const { settings } = await loadFleetTerms();
  const open = rows.find((row) => row.motorcycle.id === selected) ?? null;

  return (
    <>
      <FigureTable
        caption={t("performance.perMotorcycle")}
        testId="performance-motorcycles"
        rowHeaderLabel={t("motorcycle.one")}
        rowHeader={(row) => (
          <TextLink
            href={detailHref(row.motorcycle.id === selected ? null : row.motorcycle.id)}
            scroll={false}
            tone="quiet"
            className="inline-flex min-h-11 items-center gap-2 no-underline"
            data-testid={`performance-detail-${row.motorcycle.number}`}
            aria-expanded={row.motorcycle.id === selected}
          >
            <Plate number={row.motorcycle.number} size="sm" />
            <span className="text-ink-faint hidden text-xs sm:inline">{row.make}</span>
          </TextLink>
        )}
        columns={[
          {
            key: "days",
            header: t("performance.daysColumn"),
            cell: (row) =>
              t("week.daysOf", {
                worked: row.performance.daysWorked,
                operable: row.performance.operableDays,
              }),
          },
          {
            key: "actual",
            header: <CurrencyName />,
            cell: (row) => <Money amount={row.performance.actual} bare />,
          },
          {
            key: "shortfall",
            header: t("performance.shortfall"),
            wide: true,
            cell: (row) =>
              row.performance.shortfall > 0 ? (
                <span className="text-critical">
                  <Money amount={row.performance.shortfall} bare />
                </span>
              ) : null,
          },
          {
            key: "rate",
            header: t("performance.adjustedRate"),
            cell: (row) => (
              <RateCell
                rate={row.performance.adjustedRate}
                tone={targetTone(row.performance.adjustedRate, settings)}
              />
            ),
          },
        ]}
        rows={rows}
        rowKey={(row) => row.motorcycle.id}
      />
      {open ? (
        <section
          id={`motorcycle-${open.motorcycle.id}`}
          className="flex scroll-mt-24 flex-col gap-2"
          data-testid={`performance-${open.motorcycle.number}`}
        >
          <SectionHeader
            level={3}
            title={
              <EntityLink
                entity={{
                  kind: "motorcycle",
                  id: open.motorcycle.id,
                  number: open.motorcycle.number,
                }}
                tone="quiet"
              />
            }
            action={
              <TextLink href={detailHref(null)} scroll={false} standalone>
                {t("common.close")}
              </TextLink>
            }
          />
          <RevenueDayList days={days} />
        </section>
      ) : null}
    </>
  );
}

async function RevenueDayList({ days }: { days: readonly TakingsDay[] }) {
  const t = await getTranslations();
  const format = await getFormatter();

  if (days.length === 0) return <p className="text-ink-faint text-xs">{t("common.emptyState")}</p>;

  return (
    <ul className="flex flex-col gap-1 pt-2 text-sm">
      {days.map((revenue) => (
        <li key={revenue.id} className="flex items-baseline gap-3">
          <span className="text-ink-faint w-20 shrink-0 tabular-nums">
            <EntityLink entity={{ kind: "day", day: revenue.day }} tone="quiet">
              {formatDay(format, revenue.day, "dayNumericNoYear")}
            </EntityLink>
          </span>
          <span className="text-ink w-24 shrink-0 text-right font-medium tabular-nums">
            <Money amount={revenue.amount} />
          </span>
          <span className="text-ink-faint truncate">
            {revenue.reason
              ? enumLabel(t, "shortfallReason", revenue.reason)
              : enumLabel(t, "revenueType", revenue.type)}
          </span>
        </li>
      ))}
    </ul>
  );
}
