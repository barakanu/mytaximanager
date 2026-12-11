"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { correctPayoutEntry } from "@/app/actions/capital";
import { AccountSelect } from "@/components/domain/selects";
import { Input, LabelledField } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { DeskCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";

/** Correcting a payout to a partner from the desk (server action). */
export function CorrectPayoutForm({
  id,
  partnerId,
  date,
  amount,
  account,
  reference,
  note,
  today,
}: {
  id: string;
  partnerId: string;
  date: BusinessDay;
  amount: number;
  account: string;
  reference: string | null;
  note: string | null;
  today: BusinessDay;
}) {
  const t = useTranslations();
  return (
    <DeskCorrectionForm
      testId="correct-payout"
      action={correctPayoutEntry}
      hidden={{ id, partnerId }}
    >
      {(errors) => (
        <>
          <CorrectionDateField
            error={fieldMessage(t, errors, "date")}
            name="date"
            today={today}
            defaultValue={date}
          />
          <CorrectionAmountField
            label={t("payout.amount")}
            error={fieldMessage(t, errors, "amount")}
            name="amount"
            defaultMinor={amount}
            required
          />
          <LabelledField
            label={t("payout.paidFrom")}
            render={(control) => (
              <AccountSelect {...control} name="account" defaultValue={account} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("payout.reference") })}
            render={(control) => (
              <Input {...control} name="reference" defaultValue={reference ?? ""} maxLength={200} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.note") })}
            render={(control) => (
              <Input {...control} name="note" defaultValue={note ?? ""} maxLength={500} />
            )}
          />
        </>
      )}
    </DeskCorrectionForm>
  );
}
