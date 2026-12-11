import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { calendarBounds } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { formatDay } from "@/lib/day";
import { resolveDayParam } from "@/lib/search-params";
import { IslandBoundary } from "@/components/layout/island-boundary";
import { Page, PageHeader } from "@/components/ui/page";
import { CardStackSkeleton } from "@/components/ui/skeleton";
import { AsOfPicker } from "@/features/reporting/profitability/as-of-picker";
import { ProfitabilityBody } from "@/features/reporting/profitability/profitability-body";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("profitability");
  return { title: t("title") };
}

export default async function ProfitabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ asOf?: string | string[] }>;
}) {
  await requireUser();
  const t = await getTranslations();
  const format = await getFormatter();

  const { today, start } = await calendarBounds();
  const asOf = resolveDayParam((await searchParams).asOf, today, start);
  const asOfLabel = t("profitability.asOf", {
    date: formatDay(format, asOf),
  });

  return (
    <Page width="medium">
      <PageHeader
        place="/profitability"
        title={t("profitability.title")}
        description={t("profitability.pageHelp")}
        // The day the figures run to lives in the popover's summary, which
        // paper does not show.
        printLine={asOfLabel}
        controls={<AsOfPicker asOf={asOf} today={today} label={asOfLabel} />}
      />

      <IslandBoundary>
        <Suspense fallback={<CardStackSkeleton />}>
          <ProfitabilityBody asOf={asOf} />
        </Suspense>
      </IslandBoundary>
    </Page>
  );
}
