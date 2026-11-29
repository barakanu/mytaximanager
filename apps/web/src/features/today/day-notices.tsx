import { getFormatter, getTranslations } from "next-intl/server";
import { type BusinessDay, addDays } from "@mtm/domain";
import { Notice } from "@/components/ui/page";
import { formatDay } from "@/lib/day";

/**
 * What the reader of the day is told before the day itself: that they only
 * read it, or — to whoever records — that the day is already over, and that
 * what they record about a closed day is posted on the first open one.
 *
 * A partner reading the day is told neither of the last two: they are not
 * recording anything.
 */
export async function DayNotices({
  day,
  today,
  closedThrough,
  canWrite,
}: {
  day: BusinessDay;
  today: BusinessDay;
  /** The last day of the books' closing, or null while nothing is closed. */
  closedThrough: BusinessDay | null;
  canWrite: boolean;
}) {
  const t = await getTranslations("today");
  const format = await getFormatter();
  const closed = closedThrough !== null && day <= closedThrough;

  return (
    <>
      {canWrite ? null : (
        <Notice tone="info">
          <span data-testid="read-only-day">{t("readOnlyNotice")}</span>
        </Notice>
      )}
      {canWrite && day !== today ? (
        <Notice tone="warning">
          <span data-testid="past-day-notice">{t("pastDayNotice")}</span>
        </Notice>
      ) : null}
      {canWrite && closed && closedThrough !== null ? (
        <Notice tone="info">
          <span data-testid="closed-day-notice">
            {t("closedDayNotice", {
              date: formatDay(format, addDays(closedThrough, 1), "dayLongNoYear"),
            })}
          </span>
        </Notice>
      ) : null}
    </>
  );
}
