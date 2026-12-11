"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Account, BusinessDay } from "@mtm/domain";
import { correctCashCountEntry } from "@/app/actions/cash-counts";
import { Input, LabelledField } from "@/components/ui/field";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { DeskCorrectionForm } from "@/features/ledger/corrections/shell";
import { AccountSelect } from "@/components/domain/selects";
import { fieldMessage } from "@/lib/messages";

/** Correcting a count from its page: what was counted, again, and why. */
export function CorrectCashCountForm({
  id,
  day,
  account,
  counted,
  note,
  today,
}: {
  id: string;
  day: BusinessDay;
  account: Account;
  counted: number;
  note: string | null;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <DeskCorrectionForm testId="correct-cash-count" action={correctCashCountEntry} hidden={{ id }}>
      {(errors) => (
        <>
          <CorrectionDateField
            error={fieldMessage(t, errors, "date", undefined, locale)}
            name="date"
            today={today}
            defaultValue={day}
          />
          <LabelledField
            label={t("field.account")}
            render={(control) => (
              <AccountSelect {...control} name="account" defaultValue={account} />
            )}
          />
          <CorrectionAmountField
            label={t("cashbook.countCounted")}
            error={fieldMessage(t, errors, "counted", undefined, locale)}
            name="counted"
            defaultMinor={counted}
            required
          />
          <LabelledField
            label={t("cashbook.countReason")}
            hint={t("cashbook.countReasonHelp")}
            error={fieldMessage(t, errors, "note", undefined, locale)}
            render={(control) => (
              <Input {...control} name="note" maxLength={200} defaultValue={note ?? undefined} />
            )}
          />
        </>
      )}
    </DeskCorrectionForm>
  );
}
