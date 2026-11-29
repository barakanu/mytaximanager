import { getFormatter } from "next-intl/server";
import { dateToBusinessDay, repaymentCashFlow } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { currentBusinessDay, getRepayment, takingsCollectedFrom } from "@mtm/services";
import { formatDay } from "@/lib/day";
import { debtPartyLabel } from "@/lib/names";
import { repaymentHref, revenueHref } from "@/lib/routes";
import { EntityLink } from "@/components/ui/entity-link";
import { TextLink } from "@/components/ui/text-link";
import { Fact } from "@/components/ui/stat";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectRepaymentForm } from "@/features/ledger/corrections/repayment";
import { voidRepaymentEntry } from "@/app/actions/debts";
import { recordKind } from "../record-kind";

/**
 * A repayment on a debt, both ways: an advance a driver brings back, or a
 * supplier balance the fleet pays down. It links to the debt it reduces and,
 * when it was collected out of a day's takings, to those takings.
 */
export const REPAYMENT = recordKind({
  titleKey: "ledgerKind.REPAYMENT",
  entity: "Repayment",
  load: getRepayment,
  document: { href: repaymentHref, lineage: (repayment) => repayment },
  async view(repayment, { manager, t }) {
    const [today, takings, format] = await Promise.all([
      currentBusinessDay(),
      takingsCollectedFrom(repayment),
      getFormatter(),
    ]);
    const party = debtPartyLabel(repayment.debt, t);
    const voided = repayment.voidedAt !== null;
    const isAdvance = repaymentCashFlow(repayment.debt.type) === "in";
    return {
      header: {
        kind: "REPAYMENT",
        title: party,
        date: repayment.date,
        back: { href: "/debts", screen: t("nav.debts") },
      },
      voided: repayment.voidedAt
        ? {
            voidedAt: repayment.voidedAt,
            voidedBy: repayment.voidedBy,
            reason: repayment.voidReason,
          }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("field.amount")}
            amount={repayment.amount}
            direction={isAdvance ? "in" : "out"}
            voided={voided}
          />
        ),
        recordedBy: repayment.createdBy,
        children: (
          <>
            <Fact
              label={t("debt.one")}
              value={
                <EntityLink
                  entity={{ kind: "debt", id: repayment.debt.id, label: party }}
                  tone="quiet"
                />
              }
              tone="muted"
            />
            {takings ? (
              <Fact
                label={t("retention.collectedFrom")}
                value={
                  <TextLink
                    href={revenueHref(takings.id)}
                    tone="quiet"
                    data-testid="retention-takings-link"
                  >
                    {t("retention.takingsOf", {
                      number: takings.motorcycle.number,
                      day: formatDay(format, dateToBusinessDay(takings.date), "dayLong"),
                    })}
                  </TextLink>
                }
                tone="muted"
              />
            ) : null}
            {/* Cash comes back in for an advance and goes out for a supplier. */}
            <Fact
              label={isAdvance ? t("debt.collectedInto") : t("debt.repaidFrom")}
              value={enumLabel(t, "account", repayment.account)}
              tone="muted"
            />
            {repayment.note ? (
              <Fact
                label={t("field.note")}
                value={repayment.note}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
          </>
        ),
      },
      corrections:
        !voided && manager ? (
          <>
            <CorrectRepaymentForm
              id={repayment.id}
              debtId={repayment.debt.id}
              date={dateToBusinessDay(repayment.date)}
              amount={repayment.amount}
              account={repayment.account}
              note={repayment.note}
              today={today}
              openedOn={dateToBusinessDay(repayment.debt.contractedOn)}
            />
            <VoidForm id={repayment.id} action={voidRepaymentEntry} />
          </>
        ) : null,
      trail: { canRevert: manager },
    };
  },
});
