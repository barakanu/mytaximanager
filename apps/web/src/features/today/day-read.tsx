import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { driverName } from "@/lib/names";
import { type DayReadRow, isAsked } from "@/features/today/day-row";
import { TakingsAside } from "@/features/today/takings-aside";
import { formatDay } from "@/lib/day";
import { revenueHref } from "@/lib/routes";
import { loadFleetTerms } from "@/lib/fleet-terms.server";
import { reportFormatter } from "@/lib/report-format";
import { enumLabel } from "@mtm/platform/i18n";

/**
 * Today's takings, with nothing to type.
 *
 * One row per motorcycle, the shape the manager's recorded cards take: its
 * plate, who rode it and what came in, and the record's own page behind the row for the
 * receipt, the author and any correction. A partner reads six motorcycles in
 * one screen rather than six cards each three rows tall. A motorcycle the day
 * asks nothing of says why in place of "not recorded": at the garage since a
 * day, the driver's day, a rest day. An advance collected with the takings,
 * or on its own that day, is read back beside them, as the manager's card
 * reads it.
 */
export async function DayRead({ rows }: { rows: readonly DayReadRow[] }) {
  const [t, format, locale, { currency }] = await Promise.all([
    getTranslations(),
    getFormatter(),
    getLocale(),
    loadFleetTerms(),
  ]);
  const money = reportFormatter({ locale, currency, format, t }).exact;

  return (
    <RecordList label={t("today.title")} testId="day-read">
      {rows.map((row) => (
        <RecordRow
          key={row.motorcycleId}
          testId={`motorcycle-${row.number}`}
          href={row.recorded ? revenueHref(row.recorded.id) : undefined}
          leading={<Plate number={row.number} />}
          title={row.driver ? driverName(row.driver.name, t) : t("today.noDriver")}
          meta={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {row.recorded ? (
                <Badge tone="positive" icon="check">
                  {t("today.recorded")}
                </Badge>
              ) : isAsked(row.owed) ? (
                <Badge tone="neutral">{t("common.notRecorded")}</Badge>
              ) : null}
              {row.owed.kind === "STOOD_DOWN" ? (
                <Badge tone="warning">
                  {t("standDown.since", { date: formatDay(format, row.owed.since) })}
                </Badge>
              ) : row.owed.kind === "DRIVER" || row.owed.kind === "REST" ? (
                <Badge tone="neutral">{enumLabel(t, "dayKind", row.owed.kind)}</Badge>
              ) : null}
              {row.status !== "ACTIVE" ? (
                <Badge tone="warning">{enumLabel(t, "motorcycleStatus", row.status)}</Badge>
              ) : null}
              {row.recorded?.reason ? (
                <Badge tone="warning">{enumLabel(t, "shortfallReason", row.recorded.reason)}</Badge>
              ) : null}
              {row.recorded ? (
                <TakingsAside
                  amount={row.recorded.amount}
                  maintenanceShare={row.recorded.maintenanceShare}
                  money={money}
                />
              ) : null}
              {row.recorded?.retention ? (
                <span
                  className="text-ink-muted"
                  data-testid="retention-recorded"
                  data-account={row.recorded.retention.account}
                >
                  {t("retention.recorded", {
                    amount: money(row.recorded.retention.amount),
                    account: enumLabel(t, "account", row.recorded.retention.account),
                  })}
                </span>
              ) : null}
              {row.repaidApart > 0 ? (
                <span className="text-ink-muted" data-testid="repaid-apart">
                  {t("retention.repaidApart", { amount: money(row.repaidApart) })}
                </span>
              ) : null}
              {row.recorded?.note ? (
                <span className="text-ink-muted truncate">{row.recorded.note}</span>
              ) : null}
            </span>
          }
          amount={
            row.recorded ? (
              row.recorded.amount > 0 ? (
                <Money amount={row.recorded.amount} />
              ) : (
                <span className="text-ink-faint font-normal">{t("today.noRevenue")}</span>
              )
            ) : undefined
          }
        />
      ))}
    </RecordList>
  );
}
