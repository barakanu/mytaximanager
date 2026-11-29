import type { Route } from "next";
import { getTranslations } from "next-intl/server";
import { type BusinessDay } from "@mtm/domain";
import { performanceReport, takingsDetail, type TakingsDay } from "@mtm/services";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { hrefWith, withHash } from "@/lib/routes";
import { firstParam, idParam } from "@/lib/search-params";
import { DaysByReason } from "./days-by-reason";
import { MotorcyclePerformanceTable } from "./motorcycle-performance";
import { PerformanceFigures } from "./performance-figures";

/**
 * The fleet's period: the rate, the days it was counted over, the trend, what
 * was lost and why, and each motorcycle — the worst first, which is the one
 * worth opening the screen for.
 */
export async function PerformanceBody({
  from,
  to,
  params,
}: {
  from: BusinessDay;
  to: BusinessDay;
  params: Record<string, string | string[] | undefined>;
}) {
  const t = await getTranslations();

  // Day-by-day detail for one motorcycle at a time, asked for by link. Every
  // day of every motorcycle, rendered inside closed disclosures, was most of
  // the page's weight over a long period — and read one motorcycle at a time.
  const selected = idParam(params.motorcycle) ?? null;
  const [report, detail] = await Promise.all([
    performanceReport(from, to),
    selected ? takingsDetail(from, to, selected) : ([] as TakingsDay[]),
  ]);

  /** This page with one motorcycle's days open, or none, keeping the period. */
  const detailHref = (motorcycleId: string | null): Route => {
    const carried = Object.fromEntries(
      Object.entries(params).map(([key, value]) => [key, firstParam(value)]),
    );
    const href = hrefWith("/performance", { ...carried, motorcycle: motorcycleId ?? undefined });
    return motorcycleId ? withHash(href, `motorcycle-${motorcycleId}`) : href;
  };

  const ranked = [...report.perMotorcycle].sort(
    (a, b) => (a.performance.adjustedRate ?? 101) - (b.performance.adjustedRate ?? 101),
  );

  return (
    <>
      <PerformanceFigures overall={report.overall} />
      <DaysByReason overall={report.overall} />

      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t("performance.perMotorcycle")}
          help={t("performance.perMotorcycleHelp")}
        />
        {ranked.length === 0 ? (
          <EmptyState title={t("common.emptyState")} description={t("dashboard.noFleetYet")} />
        ) : (
          <MotorcyclePerformanceTable
            rows={ranked}
            selected={selected}
            days={detail}
            detailHref={detailHref}
          />
        )}
      </section>
    </>
  );
}
