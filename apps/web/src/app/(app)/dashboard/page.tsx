import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { businessDayToDate, previousPeriod } from "@mtm/domain";
import { calendarBounds } from "@mtm/services";
import { IslandBoundary } from "@/components/layout/island-boundary";
import { PeriodPicker } from "@/components/layout/period-picker";
import { Page, PageHeader } from "@/components/ui/page";
import { PanelSkeleton, StatGridSkeleton, StatSkeleton } from "@/components/ui/skeleton";
import { DashboardAttention } from "@/features/dashboard/islands/attention";
import { DashboardCash } from "@/features/dashboard/islands/cash";
import { DashboardDebts } from "@/features/dashboard/islands/debts";
import { DashboardPeriod } from "@/features/dashboard/islands/period";
import { DashboardRecent } from "@/features/dashboard/islands/recent";
import { DashboardResultBridge } from "@/features/dashboard/islands/result-bridge";
import { DashboardTrend } from "@/features/dashboard/islands/trend";
import type { DashboardWindow } from "@/features/dashboard/load-summary";
import { resolvePeriod } from "@/lib/period";
import { requireUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("dashboard");
  return { title: t("title") };
}

/**
 * The overview, in the order a partner reads it on a phone.
 *
 * The cash comes first and largest: it is the figure the screen is opened for,
 * and on a 390-pixel screen it and the period's sum under it — takings,
 * expenses, result — are all on screen before any scrolling
 * (`e2e/partner-figures.spec.ts` measures it). Then what wants attention, how
 * the takings ran, where the result comes from and what is owed, and the
 * latest movements. Everything that explains a figure is folded behind its
 * "i"; everything that lists records is a row that opens the record; the
 * month's statement is the next screen along in the title row.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const t = await getTranslations();
  const format = await getFormatter();

  const { today, start } = await calendarBounds();
  // Twelve weeks by default: long enough to show a trend, short enough that a
  // bar per week still has room to be read on a phone. Every period starts
  // no earlier than the activity's first day.
  const period = resolvePeriod(await searchParams, today, start, "quarter");
  // Never against days before the books opened: they hold nothing.
  const before = previousPeriod(period, start);
  const view: DashboardWindow = {
    today,
    period,
    previousFrom: before?.from ?? null,
    previousTo: before?.to ?? null,
  };

  return (
    <Page>
      <PageHeader
        place="/dashboard"
        title={t("dashboard.title")}
        printLine={t("common.periodShown", {
          range: format.dateTimeRange(
            businessDayToDate(period.from),
            businessDayToDate(period.to),
            "dayNumeric",
          ),
        })}
        controls={<PeriodPicker path="/dashboard" period={period} today={today} />}
      />

      {/* Each island fails on its own: a debt query that errors leaves the
          cash figure and the tiles beside it standing (`IslandBoundary`). */}
      {/* The cash and the period's sum, side by side on a desk: the figure
          the screen is opened for, and the sum it is read against. */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <IslandBoundary>
          <Suspense fallback={<StatSkeleton emphasis />}>
            <DashboardCash view={view} />
          </Suspense>
        </IslandBoundary>

        <IslandBoundary>
          <Suspense fallback={<StatGridSkeleton tiles={3} />}>
            <DashboardPeriod view={view} />
          </Suspense>
        </IslandBoundary>
      </div>

      {/* What needs doing, after the figures: one line each, each leading to
          the screen that says it in full. */}
      <IslandBoundary>
        <Suspense fallback={<PanelSkeleton rows={2} />}>
          <DashboardAttention view={view} />
        </Suspense>
      </IslandBoundary>

      <IslandBoundary>
        <Suspense fallback={<PanelSkeleton rows={5} />}>
          <DashboardTrend view={view} />
        </Suspense>
      </IslandBoundary>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <IslandBoundary>
          <Suspense fallback={<PanelSkeleton rows={4} />}>
            <DashboardResultBridge view={view} />
          </Suspense>
        </IslandBoundary>
        <IslandBoundary>
          <Suspense fallback={<PanelSkeleton rows={2} />}>
            <DashboardDebts today={today} />
          </Suspense>
        </IslandBoundary>
      </div>

      <IslandBoundary>
        <Suspense fallback={<PanelSkeleton rows={6} />}>
          <DashboardRecent />
        </Suspense>
      </IslandBoundary>
    </Page>
  );
}
