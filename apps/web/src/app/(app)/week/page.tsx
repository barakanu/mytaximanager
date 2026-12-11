import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  businessDayToDate,
  dueWeekdays,
  endOfWeek,
  isFleetManager,
  startOfWeek,
  workingDaysBetween,
} from "@mtm/domain";
import { calendarBounds, weekInForce } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { resolveDayParam } from "@/lib/search-params";
import { IslandBoundary } from "@/components/layout/island-boundary";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/ui/page";
import { PanelSkeleton, StatGridSkeleton } from "@/components/ui/skeleton";
import { sameYear } from "@/lib/day";
import { WeekBody } from "@/features/week/week-body";
import { WeekControls } from "@/features/week/week-controls";
import { WeekCopyButton } from "@/features/week/week-copy-button";

/**
 * The week: one motorcycle per row, one working day per column.
 *
 * This is the report the manager gives every Friday — "Moto 2: four days,
 * 24 000, rain on Monday" — drawn from the books instead of typed from
 * memory, with the button that turns it back into the message the partners
 * are used to. A day nobody has entered is drawn as a question, never as a
 * day that brought nothing in.
 */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("week");
  return { title: t("title") };
}

export default async function WeekPage({
  searchParams,
}: {
  searchParams: Promise<{ start?: string | string[] }>;
}) {
  const user = await requireUser();
  const canWrite = isFleetManager(user.role);
  const { today, start: firstDay } = await calendarBounds();
  const start = resolveDayParam((await searchParams).start, today, firstDay);
  const from = startOfWeek(start);
  const [t, format, week] = await Promise.all([
    getTranslations(),
    getFormatter(),
    weekInForce(from),
  ]);

  // The days the takings are owed, for the title: the Monday to the Friday of
  // a five-day fleet, by the week in force that Monday — whatever else the
  // grid turns out to hold.
  const worked = workingDaysBetween(from, endOfWeek(from), dueWeekdays(week.kinds));
  const first = worked[0] ?? from;
  const last = worked[worked.length - 1] ?? endOfWeek(from);

  // Written between the arrows that step through the weeks, and on paper
  // under the title, where there are no arrows. The year is noise on a week
  // of the year under way and essential on one from another.
  const range = (shape: "dayLong" | "dayLongNoYear") =>
    format.dateTimeRange(businessDayToDate(first), businessDayToDate(last), shape);

  return (
    <Page>
      <PageHeader
        place="/week"
        title={t("week.title")}
        printLine={range("dayLong")}
        actions={
          <Suspense
            fallback={
              <Button variant="secondary" icon="copy" disabled>
                {t("week.copyReport")}
              </Button>
            }
          >
            <WeekCopyButton from={from} today={today} />
          </Suspense>
        }
        controls={
          <WeekControls
            from={from}
            today={today}
            start={firstDay}
            period={range(sameYear(last, today) ? "dayLongNoYear" : "dayLong")}
          />
        }
      />

      <IslandBoundary>
        <Suspense
          fallback={
            <>
              <StatGridSkeleton />
              <PanelSkeleton rows={6} />
              <PanelSkeleton rows={4} />
            </>
          }
        >
          <WeekBody from={from} today={today} canWrite={canWrite} />
        </Suspense>
      </IslandBoundary>
    </Page>
  );
}
