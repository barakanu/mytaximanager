import { getFormatter, getTranslations } from "next-intl/server";
import { type BusinessDay, debtStanding } from "@mtm/domain";
import { debtDue } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/day";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/** What the badge reads off a debt: an open one, or a settled or voided one. */
type BadgeDebt = Parameters<typeof debtDue>[0] & { readonly settledOn?: BusinessDay | null };

/**
 * Where one debt stands, in one badge.
 *
 * Five states that exclude one another, in the order they exclude: it was
 * voided, or written off, or it is settled, or its date has passed, or it is
 * still coming. The
 * last returns nothing at all when the debt has no due date, because such a
 * debt makes no claim about when it is owed. The standing is the domain's
 * (`debtStanding`), so the list, the debt's own page and the dashboard show
 * the same state for the same debt.
 */
export async function DebtStateBadge({ debt, day }: { debt: BadgeDebt; day: BusinessDay }) {
  const t = await getTranslations();
  const format = await getFormatter();
  const { settings } = await loadFleetTerms();
  const { overdue, dueInDays } = debtStanding(debtDue(debt), day);

  if (debt.voidedAt !== null) return <Badge tone="neutral">{t("debt.voided")}</Badge>;

  if (debt.writtenOffAt) {
    return (
      <Badge tone="neutral" icon="archive">
        {t("debt.writtenOffBadge")}
      </Badge>
    );
  }

  if (debt.isSettled) {
    return (
      <Badge tone="positive" icon="check">
        {debt.settledOn
          ? t("debt.settledOn", {
              date: formatDay(format, debt.settledOn),
            })
          : t("debt.settled")}
      </Badge>
    );
  }

  if (overdue) {
    return (
      <Badge tone="critical" icon="alert">
        {t("debt.overdue")}
      </Badge>
    );
  }

  if (dueInDays === null) return null;
  return (
    <Badge tone={dueInDays <= settings.debtSoonDays ? "warning" : "neutral"}>
      {t("debt.dueInDays", { count: dueInDays })}
    </Badge>
  );
}
