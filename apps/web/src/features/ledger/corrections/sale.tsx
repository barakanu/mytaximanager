"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { correctMotorcycleSaleEntry } from "@/app/actions/fleet";
import { AccountSelect } from "@/components/domain/selects";
import { Input, LabelledField } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { DeskCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";

/** Correcting a motorcycle's sale from the desk (server action). */
export function CorrectSaleForm({
  id,
  motorcycleId,
  date,
  amount,
  account,
  note,
  today,
}: {
  id: string;
  motorcycleId: string;
  date: BusinessDay;
  amount: number;
  account: string;
  note: string | null;
  today: BusinessDay;
}) {
  const t = useTranslations();
  return (
    <DeskCorrectionForm
      testId="correct-sale"
      action={correctMotorcycleSaleEntry}
      hidden={{ id, motorcycleId }}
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
            label={t("sale.amount")}
            error={fieldMessage(t, errors, "amount")}
            name="amount"
            defaultMinor={amount}
            required
          />
          <LabelledField
            label={t("sale.account")}
            render={(control) => (
              <AccountSelect {...control} name="account" defaultValue={account} />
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
