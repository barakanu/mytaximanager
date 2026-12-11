import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { DebtRecord } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Meter } from "@/components/ui/meter";
import { cn } from "@/lib/cn";
import { reportFormatter } from "@/lib/report-format";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * What is still owed on a debt, drawn as the record's amount, with how far
 * the repayments have got under it. A voided debt is struck through and has
 * no progress to show.
 */
export async function DebtOutstanding({ debt }: { debt: DebtRecord }) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });
  const voided = debt.voidedAt !== null;
  return (
    <div className="flex flex-col gap-3">
      <div className="min-w-0">
        <p className="text-ink-muted text-sm">{t("debt.outstanding")}</p>
        <p
          className={cn(
            "figure mt-1 text-2xl [overflow-wrap:anywhere]",
            voided ? "text-ink-faint line-through" : "text-ink",
          )}
          data-testid="debt-outstanding"
        >
          <Money amount={debt.outstanding} />
        </p>
      </div>
      {voided ? null : (
        <div className="flex flex-col gap-2">
          {/* How far the repayments have got, in the money's own units:
              the bar clamps a zero initial amount to nothing drawn. */}
          <Meter
            value={debt.repaid}
            max={debt.initialAmount}
            label={t("debt.repayments")}
            tone={debt.isSettled ? "positive" : "ink"}
          />
          <p className="text-ink-faint text-xs tabular-nums">
            {t("debt.repaidShare", {
              repaid: money.exact(debt.repaid),
              initial: money.exact(debt.initialAmount),
            })}
          </p>
        </div>
      )}
    </div>
  );
}
