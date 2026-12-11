import { getTranslations } from "next-intl/server";
import {
  type Performance,
  type PlannedStandDownReason,
  StandDownReason,
  isMemberOf,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { BarList } from "@/components/chart/bar-list";
import { CHART_INK, SERIES } from "@/components/chart/tokens";
import { Money } from "@/components/domain/money";
import { SectionHeader } from "@/components/ui/page";

/**
 * Setbacks and decisions apart: the first list is where a decision is owed,
 * the second is the record of decisions already taken — a motorcycle declared
 * off the road among them, under the reason it was declared for.
 */
export async function DaysByReason({ overall }: { overall: Performance }) {
  const t = await getTranslations();
  // A stand-down's reason is labelled as one; maintenance reads the same
  // either way, and "other" in this list can only be a stand-down's.
  const label = (reason: PlannedStandDownReason) =>
    isMemberOf(StandDownReason, reason)
      ? enumLabel(t, "standDownReason", reason)
      : enumLabel(t, "shortfallReason", reason);
  const rows = (list: Performance["plannedStandDownsByReason"]) =>
    list.map((loss) => ({
      key: loss.reason,
      label: label(loss.reason),
      value: loss.forgoneRevenue,
      display: <Money amount={loss.forgoneRevenue} />,
      meta: t("performance.daysAffected", { count: loss.days }),
    }));

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t("performance.lossesByReason")}
          help={t("performance.lossByReasonHelp")}
        />
        <BarList
          colour={SERIES.shortfall}
          emptyLabel={t("performance.noLosses")}
          data={rows(overall.lossesByReason)}
        />
      </section>
      <section className="flex flex-col gap-3">
        <SectionHeader
          title={t("performance.plannedStandDown")}
          help={t("performance.plannedStandDownHelp")}
        />
        <BarList
          colour={CHART_INK.neutral}
          emptyLabel={t("performance.noPlannedStandDowns")}
          data={rows(overall.plannedStandDownsByReason)}
        />
      </section>
    </div>
  );
}
