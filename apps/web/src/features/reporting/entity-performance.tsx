import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { type BusinessDay } from "@mtm/domain";
import { driverPerformance } from "@mtm/services";
import { PeriodPicker } from "@/components/layout/period-picker";
import { Card, CardBody, CardFooter, CardHeader } from "@/components/ui/card";
import { Figure } from "@/components/ui/stat";
import { Money, Percent } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { TextLink } from "@/components/ui/text-link";
import { periodQuery, type Period } from "@/lib/period";
import { meetsTarget } from "@/lib/quality";
import { reportFormatter } from "@/lib/report-format";
import { driverHref, hrefWith, withHash } from "@/lib/routes";
import { EmptyState } from "@/components/ui/page";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * One driver's days over a period, for the driver's own page.
 *
 * The period is the page's own, in its URL, twelve weeks by default — the
 * performance screen's default window, so the figure here and the one on the
 * report are the same figure until the reader picks another. The link carries
 * the period to the driver's line on the performance screen. A driver with no
 * day in the period is told so rather than shown a row of dashes.
 */
export async function DriverPerformanceSection({
  driverId,
  period,
  today,
}: {
  driverId: string;
  period: Period;
  today: BusinessDay;
}) {
  const [rows, t, format, locale] = await Promise.all([
    driverPerformance(period.from, period.to, { driverId }),
    getTranslations(),
    getFormatter(),
    getLocale(),
  ]);
  const { currency, settings } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const row = rows[0] ?? null;

  return (
    <Card data-testid="driver-performance-section" id="figures" className="scroll-mt-20">
      <CardHeader
        title={t("driverPerformance.section")}
        level={2}
        action={<PeriodPicker path={driverHref(driverId)} period={period} today={today} />}
      />
      <CardBody className="flex flex-col gap-4">
        {row === null ? (
          <EmptyState compact title={t("driverPerformance.noDays")} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Figure label={t("performance.daysWorked")} value={row.daysWorked} />
              <Figure label={t("performance.actual")} value={<Money amount={row.actual} />} />
              <Figure
                label={t("performance.adjustedRate")}
                value={<Percent value={row.adjustedRate} />}
                tone={
                  row.adjustedRate === null
                    ? "default"
                    : meetsTarget(row.adjustedRate, settings)
                      ? "positive"
                      : "warning"
                }
              />
              <Figure
                label={t("driverPerformance.daysWithoutTakings")}
                value={row.daysWithoutTakings}
                tone={row.absences > 0 ? "warning" : "default"}
              />
            </div>
            <p className="text-ink-faint text-xs">
              <Joined
                parts={[
                  t("driverPerformance.absences", { count: row.absences }),
                  row.advances
                    ? t("today.openAdvance", { amount: money.exact(row.advances.outstanding) })
                    : null,
                ]}
              />
            </p>
          </>
        )}
      </CardBody>
      <CardFooter className="py-2">
        <TextLink
          href={withHash(hrefWith("/performance", periodQuery(period)), `driver-${driverId}`)}
          standalone
          data-testid="driver-days-link"
        >
          {t("driverPerformance.seeDays")}
        </TextLink>
      </CardFooter>
    </Card>
  );
}
