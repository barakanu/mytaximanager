import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay, DayCoverage } from "@mtm/domain";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/page";
import { Icon } from "@/components/ui/icon";
import { dayHref } from "@/lib/routes";
import { formatDay } from "@/lib/day";

/** Past this many, the oldest are listed and the rest counted. */
const MOST_DAYS_LISTED = 31;

/**
 * The days still to record, each a chip that opens that day's entry screen.
 *
 * One component for every screen that says the record is behind — the day's
 * catch-up, the dashboard, the week, the month's statement, performance —
 * over the one list the services compute (`daysToRecord`), so two screens
 * cannot name different days. A chip rather than a row: three weeks of gaps
 * as 44-pixel rows was a screen of its own, and a day's name with how many
 * motorcycles it lacks fits in a tap-sized pill.
 */
export async function DaysToRecord({
  days,
  current,
  testId = "days-to-record",
}: {
  days: readonly DayCoverage[];
  /** The day on screen, marked in the list when it is one of them. */
  current?: BusinessDay;
  testId?: string;
}): Promise<React.ReactElement> {
  const t = await getTranslations("today");
  const format = await getFormatter();
  const listed = days.slice(0, MOST_DAYS_LISTED);
  const more = days.length - listed.length;

  return (
    <section className="flex flex-col gap-3" data-testid={testId}>
      {/* The count opposite the heading, where a phone keeps it on its line. */}
      <SectionHeader
        title={t("daysToRecord")}
        help={t("daysToRecordHelp")}
        action={
          days.length > 0 ? (
            <Badge tone="warning" icon="alert">
              {t("missingDaysCount", { count: days.length })}
            </Badge>
          ) : null
        }
      />
      {days.length === 0 ? (
        <p className="text-positive flex items-center gap-2 text-sm">
          <Icon name="check" size="1.05em" />
          {t("daysToRecordNone")}
        </p>
      ) : (
        <ul className="flex flex-wrap items-center gap-2">
          {listed.map((coverage) => (
            <li key={coverage.day}>
              <Link
                href={dayHref(coverage.day)}
                aria-current={coverage.day === current ? "page" : undefined}
                data-testid="day-to-record"
                className="bg-fill hover:bg-fill-strong aria-[current]:bg-fill-strong rounded-control inline-flex min-h-11 items-center gap-2 px-4 text-sm transition-colors"
              >
                <span className="text-ink">
                  {formatDay(format, coverage.day, "weekdayShort")}{" "}
                  {formatDay(format, coverage.day, "dayShort")}
                </span>
                <span className="text-warning text-xs font-medium tabular-nums">
                  {t("missingOnDay", { count: coverage.missing })}
                </span>
              </Link>
            </li>
          ))}
          {more > 0 ? (
            <li className="text-ink-faint px-1 text-sm">
              {t("daysToRecordMore", { count: more })}
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
