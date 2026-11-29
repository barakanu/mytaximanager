import { getFormatter, getTranslations } from "next-intl/server";
import { dateToBusinessDay, repaymentCashFlow, type BusinessDay } from "@mtm/domain";
import type { StandingDebt } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Joined } from "@/components/domain/row-parts";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { TextLink } from "@/components/ui/text-link";
import { DebtStateBadge } from "@/features/debts/debt-state-badge";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { RepaymentForm } from "@/features/ledger/forms/repayment-form";
import { debtPartyLabel } from "@/lib/names";
import { debtHref } from "@/lib/routes";

/**
 * One late debt on the day: who it is with, what is still owed, and the form
 * to collect or repay without leaving for the debt's own page. The detail
 * link stays for corrections and the trail.
 */
export async function LateDebtSettle({ debt, day }: { debt: StandingDebt; day: BusinessDay }) {
  const t = await getTranslations();
  const format = await getFormatter();
  const bringsCashIn = repaymentCashFlow(debt.type) === "in";

  return (
    <li data-testid={`debt-${debt.id}`} className="flex flex-col">
      <div className="flex min-h-14 min-w-0 items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="text-ink line-clamp-2 text-base [overflow-wrap:anywhere]">
            {debtPartyLabel(debt, t)}
          </span>
          <span className="text-ink-faint mt-1 line-clamp-2 block text-sm [overflow-wrap:anywhere]">
            <Joined
              parts={[
                enumLabel(t, "debtType", debt.type),
                <span key="date" className="whitespace-nowrap">
                  {debt.dueOn
                    ? t("debt.dueOnDate", { date: format.dateTime(debt.dueOn, "dayNumeric") })
                    : t("debt.contractedOnDate", {
                        date: format.dateTime(debt.contractedOn, "dayNumeric"),
                      })}
                </span>,
              ]}
            />
          </span>
          <span className="mt-2 flex flex-wrap items-center gap-2 sm:hidden">
            <CorrectionBadge correctsId={debt.correctsId} />
            <DebtStateBadge debt={debt} day={day} />
          </span>
        </span>
        <span className="hidden shrink-0 sm:inline">
          <span className="flex flex-wrap items-center gap-2">
            <CorrectionBadge correctsId={debt.correctsId} />
            <DebtStateBadge debt={debt} day={day} />
          </span>
        </span>
        <span className="text-ink shrink-0 text-right text-base font-medium tabular-nums">
          <Money amount={debt.outstanding} />
        </span>
      </div>
      <div className="border-line flex flex-col gap-2 border-t px-4 pt-2 pb-3">
        <LazyDisclosure
          summary={bringsCashIn ? t("today.openDebtsCollect") : t("today.openDebtsRepay")}
          icon="plus"
          tone="quiet"
          testId={`settle-debt-${debt.id}`}
        >
          <RepaymentForm
            debtId={debt.id}
            openedOn={dateToBusinessDay(debt.contractedOn)}
            today={day}
            isAdvance={bringsCashIn}
          />
        </LazyDisclosure>
        <TextLink href={debtHref(debt.id)} standalone className="text-sm">
          {t("today.openDebtsDetail")}
        </TextLink>
      </div>
    </li>
  );
}
