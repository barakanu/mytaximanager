import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { businessDayToDate, endOfMonth, isFleetManager } from "@mtm/domain";
import { calendarBounds, fleetBillingView } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { joinParts } from "@/components/domain/row-parts";
import { capitalised, formatDay } from "@/lib/day";
import { resolveMonthParam } from "@/lib/search-params";
import { IslandBoundary } from "@/components/layout/island-boundary";
import { Button, ButtonLink } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/ui/page";
import { PrintButton } from "@/components/ui/print-button";
import { PanelSkeleton, StatGridSkeleton } from "@/components/ui/skeleton";
import { StatementBody } from "@/features/statement/statement-body";
import { StatementControls } from "@/features/statement/statement-controls";
import { StatementCopyButton } from "@/features/statement/statement-copy-button";

/**
 * The month on one page: what came in, what went out, where the cash stands
 * and what is still owed — the statement the partners used to be sent by
 * hand. Printable as it is, and copied as a message with one button.
 */

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("statement");
  return { title: t("title") };
}

export default async function StatementPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const { today, start } = await calendarBounds();
  const month = resolveMonthParam((await searchParams).month, today, start);
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);

  const monthLabel = capitalised(formatDay(format, month, "monthLong"), locale);
  const lastDay = endOfMonth(month);
  // The days the figures run to: the whole month, or as far as today.
  const to = lastDay < today ? lastDay : today;

  return (
    <Page>
      <PageHeader
        place="/statement"
        title={t("statement.title")}
        // On paper the month is under the title, with the days the figures
        // run to; on screen it is between the arrows that step through the
        // months.
        printLine={joinParts(t("common.separator"), [
          monthLabel,
          t("common.periodShown", {
            range: format.dateTimeRange(
              businessDayToDate(month),
              businessDayToDate(to),
              "dayNumeric",
            ),
          }),
        ])}
        actions={
          <>
            {mayWrite ? (
              <ButtonLink href="/closing" variant="secondary" data-testid="statement-close-books">
                {t("statement.closeBooks")}
              </ButtonLink>
            ) : null}
            <PrintButton label={t("common.print")} testId="print-statement" />
            <Suspense
              fallback={
                <Button variant="secondary" icon="copy" disabled>
                  {t("statement.copyStatement")}
                </Button>
              }
            >
              <StatementCopyButton month={month} today={today} />
            </Suspense>
          </>
        }
        controls={
          <StatementControls
            month={month}
            today={today}
            start={start}
            period={<span data-testid="statement-month">{monthLabel}</span>}
          />
        }
      />

      <IslandBoundary>
        <Suspense
          fallback={
            <>
              <StatGridSkeleton />
              <PanelSkeleton rows={5} />
              <PanelSkeleton rows={4} />
              <PanelSkeleton rows={4} />
            </>
          }
        >
          <StatementBody month={month} today={today} />
        </Suspense>
      </IslandBoundary>
    </Page>
  );
}
