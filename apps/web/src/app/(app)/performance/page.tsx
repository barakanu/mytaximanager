import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { businessDayToDate } from "@mtm/domain";
import { calendarBounds } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { resolvePeriod } from "@/lib/period";
import { IslandBoundary } from "@/components/layout/island-boundary";
import { PeriodPicker } from "@/components/layout/period-picker";
import { Page, PageHeader } from "@/components/ui/page";
import { PanelSkeleton, StatGridSkeleton } from "@/components/ui/skeleton";
import { DriverPerformanceList } from "@/features/reporting/driver-performance-list";
import { ExportMenu } from "@/features/reporting/export-links";
import { PerformanceBody } from "@/features/reporting/performance/performance-body";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("performance");
  return { title: t("title") };
}

export default async function PerformancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const t = await getTranslations();
  const format = await getFormatter();

  const params = await searchParams;
  const { today, start } = await calendarBounds();
  const period = resolvePeriod(params, today, start, "quarter");

  return (
    <Page>
      <PageHeader
        place="/performance"
        title={t("performance.title")}
        description={t("performance.pageHelp")}
        printLine={t("common.periodShown", {
          range: format.dateTimeRange(
            businessDayToDate(period.from),
            businessDayToDate(period.to),
            "dayNumeric",
          ),
        })}
        actions={<ExportMenu datasets={["revenues"]} from={period.from} to={period.to} />}
        controls={<PeriodPicker path="/performance" period={period} today={today} />}
      />

      <IslandBoundary>
        <Suspense
          fallback={
            <>
              <StatGridSkeleton />
              <PanelSkeleton rows={5} />
              <PanelSkeleton rows={6} />
            </>
          }
        >
          <PerformanceBody from={period.from} to={period.to} params={params} />
        </Suspense>
      </IslandBoundary>

      {/* The drivers' figures are their own query: a failure there leaves the
          fleet's figures above it standing. */}
      <IslandBoundary>
        <Suspense fallback={<PanelSkeleton rows={4} />}>
          <DriverPerformanceList from={period.from} to={period.to} />
        </Suspense>
      </IslandBoundary>
    </Page>
  );
}
