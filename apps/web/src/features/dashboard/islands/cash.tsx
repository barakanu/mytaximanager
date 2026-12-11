import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Money } from "@/components/domain/money";
import { Icon } from "@/components/ui/icon";
import { Stat } from "@/components/ui/stat";
import { periodQuery } from "@/lib/period";
import { reportFormatter } from "@/lib/report-format";
import { hrefWith } from "@/lib/routes";
import { type DashboardWindow, loadSummary } from "../load-summary";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * What the fleet holds now, and how fresh that is.
 *
 * The cash is the one figure drawn a size larger, with its split between the
 * two accounts under it. Beneath, when the last entry reached the books: a flat
 * week and a week nobody typed in look the same on every figure below.
 */
export async function DashboardCash({ view }: { view: DashboardWindow }) {
  const t = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const { balances, lastEntryAt } = await loadSummary(view);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });

  return (
    <div className="flex flex-col gap-2">
      <Stat
        data-testid="dashboard-cash"
        emphasis
        label={t("dashboard.cashPosition")}
        href={hrefWith("/cashbook", periodQuery(view.period))}
        value={<Money amount={balances.total} />}
        hint={t("dashboard.cashSplit", {
          cash: money.exact(balances.cash),
          fund: money.exact(balances.maintenanceFund),
        })}
        tone={balances.total < 0 ? "critical" : "default"}
      />
      <p className="text-ink-faint flex items-center gap-2 px-1 text-xs" data-testid="last-entry">
        <Icon name="calendar" size="1.05em" />
        {lastEntryAt
          ? t("dashboard.lastEntryAt", {
              // The fleet's own clock, which the instant formats take from the
              // request configuration rather than from a second read of the
              // operating terms here.
              date: format.dateTime(lastEntryAt, "instantShortWithTime"),
            })
          : t("dashboard.noEntryYet")}
      </p>
    </div>
  );
}
