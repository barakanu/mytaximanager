import { getLocale, getTranslations } from "next-intl/server";
import type { WeekStatement } from "@mtm/services";
import { currencyName } from "@/components/chart/axis-format";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/page";
import { WeekCards } from "./week-cards";
import { WeekTable } from "./week-table";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * The grid itself: a table on a desk, a card per motorcycle on a phone.
 *
 * Both are drawn from the same cells, and only one is ever visible, as
 * `DataTable` does it — a table five columns wide does not fit a phone, and a
 * card per motorcycle is what a thumb can read. Every amount in it is digits
 * alone, the currency named once under the title.
 */
export async function WeekGrid({ week, canWrite }: { week: WeekStatement; canWrite: boolean }) {
  const [t, locale, { currency }] = await Promise.all([
    getTranslations(),
    getLocale(),
    loadFleetTerms(),
  ]);

  if (week.rows.length === 0) {
    return (
      <EmptyState
        title={t("common.emptyState")}
        description={t("week.noFleet")}
        className="print:hidden"
      />
    );
  }

  return (
    <Card data-testid="week-grid">
      <CardHeader
        title={t("week.grid")}
        help={t("week.gridHelp")}
        description={t("performance.amountsIn", { currency: currencyName(currency, locale) })}
      />
      <div className="hidden overflow-x-auto px-2 pb-2 md:block">
        <WeekTable week={week} canWrite={canWrite} />
      </div>
      <WeekCards week={week} canWrite={canWrite} />
    </Card>
  );
}
