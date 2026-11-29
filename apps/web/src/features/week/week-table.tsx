import { useFormatter, useTranslations } from "next-intl";
import type { WeekStatement } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { formatDay } from "@/lib/day";
import Link from "next/link";
import { Plate } from "@/components/domain/plate";
import { EntityLink } from "@/components/ui/entity-link";
import { motorcycleHref } from "@/lib/routes";
import { WeekCell } from "./week-cell";

/**
 * The week as a table, for a desk: a motorcycle per row, a day per column,
 * the row's total and days worked at its end, and each day's total at the
 * foot (the service's `dayTotals`).
 */
export function WeekTable({ week, canWrite }: { week: WeekStatement; canWrite: boolean }) {
  const t = useTranslations();
  const format = useFormatter();
  const dayOfMonth = (day: string) => format.number(Number(day.slice(8)));

  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{t("week.gridCaption")}</caption>
      <thead>
        <tr className="text-ink-faint text-xs">
          <th scope="col" className="px-3 py-3 text-left font-medium">
            {t("week.motorcycleColumn")}
          </th>
          {week.days.map((day) => (
            <th key={day} scope="col" className="px-2 py-3 text-right font-medium">
              <EntityLink entity={{ kind: "day", day }} tone="quiet">
                <span className="block">{formatDay(format, day, "weekdayShort")}</span>
                <span className="text-ink-faint tabular-nums">{dayOfMonth(day)}</span>
              </EntityLink>
            </th>
          ))}
          <th scope="col" className="px-3 py-3 text-right font-medium">
            {t("common.total")}
          </th>
        </tr>
      </thead>
      <tbody>
        {week.rows.map((row) => (
          <tr
            key={row.motorcycle.id}
            className="border-line/60 border-b"
            data-testid={`week-row-${row.motorcycle.number}`}
          >
            <th scope="row" className="px-3 py-2 text-left font-normal">
              <span className="flex items-center gap-3">
                <Link href={motorcycleHref(row.motorcycle.id)} className="shrink-0">
                  <Plate number={row.motorcycle.number} size="sm" />
                </Link>
                <span className="text-ink-muted block text-sm">
                  {row.rider ? (
                    <EntityLink
                      entity={{ kind: "driver", id: row.rider.id, name: row.rider.name }}
                      tone="quiet"
                    />
                  ) : (
                    t("today.noDriver")
                  )}
                </span>
              </span>
            </th>
            {row.days.map((entry) => (
              <td key={entry.day} className="px-1 py-1 text-right align-middle">
                <WeekCell entry={entry} layout="table" canWrite={canWrite} />
              </td>
            ))}
            <td className="px-3 py-2 text-right align-middle">
              <span className="text-ink block font-semibold tabular-nums">
                <Money amount={row.total} bare />
              </span>
              <span className="text-ink-faint block text-xs">
                {t("week.daysOf", { worked: row.daysWorked, operable: row.operableDays })}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="text-ink-muted">
          <th scope="row" className="px-3 py-3 text-left font-medium">
            {t("today.dayTotal")}
          </th>
          {week.dayTotals.map((total, index) => (
            <td key={week.days[index]} className="px-2 py-3 text-right font-semibold tabular-nums">
              {total > 0 ? <Money amount={total} bare /> : null}
            </td>
          ))}
          <td className="text-ink px-3 py-3 text-right font-semibold tabular-nums">
            <Money amount={week.actual} bare />
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
