import { getFormatter, getTranslations } from "next-intl/server";
import type { MotorcycleProfitability } from "@mtm/domain";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/day";
import { isProjectionMeaningful } from "@/lib/quality";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * Where a motorcycle stands on paying back its launch, in a few words under
 * its plate: paid back on such a day, sold, so many weeks to go at its pace,
 * or not paying back at all. Small text that wraps, not a tag: a tag does not
 * wrap, and on a phone it pushed the table's figures off the screen.
 */
export async function RecoveryBadge({ entry }: { entry: MotorcycleProfitability }) {
  const t = await getTranslations();
  const { settings } = await loadFleetTerms();
  const format = await getFormatter();

  const line = (text: string, tone: "positive" | "critical" | "quiet", check = false) => (
    <span
      className={cn(
        "flex items-center gap-1 text-xs leading-snug",
        tone === "positive" && "text-positive font-medium",
        tone === "critical" && "text-critical font-medium",
        tone === "quiet" && "text-ink-faint",
      )}
    >
      {check ? <Icon name="check" size="1em" className="shrink-0" /> : null}
      {text}
    </span>
  );

  if (entry.hasRecovered) {
    return line(
      entry.recoveredOn
        ? t("profitability.recoveredOn", { date: formatDay(format, entry.recoveredOn) })
        : t("profitability.recovered"),
      "positive",
      true,
    );
  }
  if (entry.hasLeftService) return line(t("motorcycleStatus.SOLD"), "quiet");
  if (isProjectionMeaningful(entry.estimatedWeeksLeft, settings)) {
    return line(
      t("profitability.estimatedWeeksLeft", { count: entry.estimatedWeeksLeft }),
      "quiet",
    );
  }
  const stalled = entry.weeklyPace !== null && entry.weeklyPace <= 0;
  return stalled
    ? line(t("profitability.notRecovering"), "critical")
    : line(t("profitability.notEnoughHistory"), "quiet");
}
