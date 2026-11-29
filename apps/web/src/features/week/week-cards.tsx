import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { WeekStatement } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { formatDay } from "@/lib/day";
import { dayHref, motorcycleHref } from "@/lib/routes";
import { driverName } from "@/lib/names";
import { dayRuns } from "./day-runs";
import { WeekCell } from "./week-cell";

/**
 * The week on a phone, as the book draws it: one line per motorcycle, one
 * narrow column per day, the week's total at the end of the line and each
 * day's under its column.
 *
 * It was a card per motorcycle — its name, its total, then the weekdays and
 * the week under them — and six motorcycles were two screens of cards that
 * could not be read against each other. In one grid the eye runs down a day
 * and across a motorcycle; a gap, a short day or a week at the garage stands
 * out of the column it breaks. The amounts are compact ("6 k"): six columns
 * share 390 pixels. Days that say the same thing — at the garage for one
 * reason, nobody on duty — are still one box across them (`dayRuns`).
 */
export function WeekCards({ week, canWrite }: { week: WeekStatement; canWrite: boolean }) {
  const t = useTranslations();
  const format = useFormatter();

  return (
    <div className="px-2 pb-2 md:hidden">
      <table className="w-full table-fixed border-collapse text-sm" data-testid="week-matrix">
        <caption className="sr-only">{t("week.gridCaption")}</caption>
        <colgroup>
          <col className="w-11" />
          {week.days.map((day) => (
            <col key={day} />
          ))}
          <col className="w-14" />
        </colgroup>
        <thead>
          <tr className="text-ink-faint text-xs">
            <th scope="col" className="py-2 font-normal">
              <span className="sr-only">{t("week.motorcycleColumn")}</span>
            </th>
            {week.days.map((day) => (
              <th key={day} scope="col" className="px-1 py-1 font-normal">
                {/* The day's own screen, to read it or record it. */}
                <Link
                  href={dayHref(day)}
                  className="hover:text-ink flex min-h-11 flex-col items-center justify-center leading-tight"
                >
                  <span>{formatDay(format, day, "weekdayShort")}</span>
                  <span className="text-ink-muted font-medium tabular-nums">
                    {format.number(Number(day.slice(8)))}
                  </span>
                </Link>
              </th>
            ))}
            <th scope="col" className="py-2 pr-1 text-right font-normal">
              {t("common.total")}
            </th>
          </tr>
        </thead>
        <tbody>
          {week.rows.map((row) => (
            <tr
              key={row.motorcycle.id}
              className="border-line/60 border-b"
              data-testid={`week-card-${row.motorcycle.number}`}
            >
              <th scope="row" className="py-1 font-normal">
                <Link
                  href={motorcycleHref(row.motorcycle.id)}
                  className="inline-flex min-h-11 items-center"
                  title={row.rider ? driverName(row.rider.name, t) : t("today.noDriver")}
                >
                  <Plate number={row.motorcycle.number} size="sm" />
                </Link>
              </th>
              {dayRuns(row.days).map((run) => (
                <td key={run[0].day} colSpan={run.length} className="px-1 py-1 align-middle">
                  <WeekCell entry={run[0]} layout="card" canWrite={canWrite} />
                  {/* How many days the box stands for, for a reader who cannot
                      see how many columns it crosses. */}
                  {run.length > 1 ? (
                    <span className="sr-only">{t("common.day", { count: run.length })}</span>
                  ) : null}
                </td>
              ))}
              <td className="text-ink py-1 pr-1 text-right align-middle font-semibold tabular-nums">
                <Money amount={row.total} bare compact />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="text-ink-muted text-xs">
            <th scope="row" className="py-2 text-left font-normal">
              <span className="sr-only">{t("today.dayTotal")}</span>
            </th>
            {week.dayTotals.map((total, index) => (
              <td key={week.days[index]} className="py-2 text-center font-medium tabular-nums">
                {total > 0 ? <Money amount={total} bare compact /> : null}
              </td>
            ))}
            <td className="text-ink py-2 pr-1 text-right text-sm font-semibold tabular-nums">
              <Money amount={week.actual} bare compact />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
