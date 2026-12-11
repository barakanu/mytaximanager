"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toMajorString, type BusinessDay } from "@mtm/domain";
import { AccountSelect } from "@/components/domain/selects";
import { Input, LabelledField } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { prepareRepaymentCorrection } from "@/features/ledger/payloads/corrections";
import { QueuedCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/** Correcting a repayment through the offline queue. */
export function CorrectRepaymentForm({
  id,
  debtId,
  date,
  amount,
  account,
  note,
  today,
  openedOn,
}: {
  id: string;
  debtId: string;
  date: BusinessDay;
  amount: number;
  account: string;
  note: string | null;
  today: BusinessDay;
  /** The day the debt was opened: nothing is repaid before it existed. */
  openedOn: BusinessDay;
}) {
  const t = useTranslations();
  const { currency } = useFleetTerms();
  const [amountText, setAmountText] = useState(() => toMajorString(amount, currency));
  const [day, setDay] = useState<string>(date);
  const [nextAccount, setNextAccount] = useState(account);
  const [nextNote, setNextNote] = useState(note ?? "");

  return (
    <QueuedCorrectionForm
      testId="correct-repayment"
      id={id}
      prepare={(changeReason) =>
        prepareRepaymentCorrection(
          { id, debtId, day, amountText, account: nextAccount, note: nextNote },
          changeReason,
        )
      }
    >
      {(fieldErrors) => (
        <>
          <CorrectionAmountField
            error={fieldMessage(t, fieldErrors, "amount")}
            value={amountText}
            onChange={(event) => setAmountText(event.target.value)}
          />
          <CorrectionDateField
            today={today}
            min={openedOn}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
          <LabelledField
            label={t("debt.paidFrom")}
            render={(control) => (
              <AccountSelect
                {...control}
                value={nextAccount}
                onChange={(event) => setNextAccount(event.target.value)}
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.note") })}
            render={(control) => (
              <Input
                {...control}
                value={nextNote}
                maxLength={2000}
                onChange={(event) => setNextNote(event.target.value)}
              />
            )}
          />
        </>
      )}
    </QueuedCorrectionForm>
  );
}
