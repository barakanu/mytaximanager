import { getFormatter, getTranslations } from "next-intl/server";
import { type BusinessDay, dateToBusinessDay, repaymentCashFlow } from "@mtm/domain";
import type { DebtRecord } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { joinParts } from "@/components/domain/row-parts";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { RepaymentForm } from "@/features/ledger/forms/repayment-form";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { voidedWording } from "@/features/ledger/record/voided-note";
import { Inset } from "@/components/ui/inset";
import { repaymentHref } from "@/lib/routes";

/**
 * A debt's repayments, each a row into its own page, live and cancelled in
 * the order they landed — and, for the manager, the way to record the next
 * one, folded above them so the list is what the card shows. Nothing is drawn
 * when there is neither a repayment nor one to record. An advance written off
 * takes none. The card is anchored at `#collect`, where a driver's leaving
 * sends the manager who chooses to collect an advance now.
 */
export async function DebtRepayments({
  debt,
  today,
  isManager,
}: {
  debt: DebtRecord;
  /** The fleet's today: a repayment is recorded no later than it. */
  today: BusinessDay;
  isManager: boolean;
}) {
  const voided = debt.voidedAt !== null;
  const collectible = isManager && !voided && !debt.isSettled && debt.writtenOffAt === null;
  const repayments = debt.repaymentTrail.map((repayment) => ({
    repayment,
    voided: repayment.voidedAt !== null,
  }));
  if (repayments.length === 0 && !collectible) return null;

  const t = await getTranslations();
  const format = await getFormatter();
  const bringsCashIn = repaymentCashFlow(debt.type) === "in";
  const separator = t("common.separator");

  return (
    <Card id="collect" className="scroll-mt-20">
      <CardHeader title={t("debt.repayments")} />
      <CardBody className="flex flex-col gap-4 pt-3">
        {collectible ? (
          <Disclosure summary={bringsCashIn ? t("debt.collect") : t("debt.repay")} icon="plus">
            <Inset>
              <RepaymentForm
                debtId={debt.id}
                openedOn={dateToBusinessDay(debt.contractedOn)}
                today={today}
                isAdvance={bringsCashIn}
              />
            </Inset>
          </Disclosure>
        ) : null}
        {repayments.length > 0 ? (
          <RecordList label={t("debt.repayments")}>
            {repayments.map(({ repayment, voided: cancelled }) => (
              <RecordRow
                key={repayment.id}
                href={repaymentHref(repayment.id)}
                title={format.dateTime(repayment.date, "dayLong")}
                meta={
                  cancelled && repayment.voidedAt
                    ? joinParts(separator, [
                        voidedWording(
                          t,
                          format.dateTime(repayment.voidedAt, "dayNumeric"),
                          repayment.voidedBy,
                        ),
                        repayment.voidReason
                          ? t("correction.voidedBecause", { reason: repayment.voidReason })
                          : null,
                      ])
                    : joinParts(separator, [
                        enumLabel(t, "account", repayment.account),
                        repayment.note,
                      ])
                }
                amount={<Money amount={repayment.amount} />}
                badge={
                  <CorrectionBadge
                    voidedAt={repayment.voidedAt}
                    correctsId={repayment.correctsId}
                  />
                }
                muted={cancelled}
                testId={cancelled ? "voided-repayment" : "repayment"}
              />
            ))}
          </RecordList>
        ) : null}
      </CardBody>
    </Card>
  );
}
