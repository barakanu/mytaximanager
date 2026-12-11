"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { correctContributionEntry } from "@/app/actions/capital";
import { AmountInput } from "@/components/domain/amount-input";
import { Input, LabelledField } from "@/components/ui/field";
import { ContributionPegCheck } from "@/features/capital/contribution-peg-check";
import { CorrectionAmountField, CorrectionDateField } from "@/features/ledger/corrections/fields";
import { DeskCorrectionForm } from "@/features/ledger/corrections/shell";
import { fieldMessage } from "@/lib/messages";

/** Correcting a partner's contribution from the desk (server action). */
export function CorrectContributionForm({
  id,
  partnerId,
  date,
  amount,
  reference,
  purpose,
  foreignCurrency,
  transfer,
  today,
}: {
  id: string;
  partnerId: string;
  date: BusinessDay;
  amount: number;
  reference: string | null;
  purpose: string | null;
  foreignCurrency: { code: string; minorUnitExponent: number } | null;
  transfer: { amount: number; fees: number } | null;
  today: BusinessDay;
}) {
  const t = useTranslations();
  return (
    <DeskCorrectionForm
      testId="correct-contribution"
      action={correctContributionEntry}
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
            error={fieldMessage(t, errors, "amount")}
            name="amount"
            defaultMinor={amount}
            required
          />
          {/* The successor is written from these fields alone: a transfer
              left off the form is a transfer the correction drops. */}
          {foreignCurrency ? (
            <>
              <LabelledField
                label={t("contribution.foreignAmount", { currency: foreignCurrency.code })}
                error={fieldMessage(t, errors, "foreignAmount")}
                render={(control) => (
                  <AmountInput
                    {...control}
                    name="foreignAmount"
                    currency={foreignCurrency}
                    defaultMinor={transfer?.amount}
                  />
                )}
              />
              <LabelledField
                label={t("contribution.foreignFees", { currency: foreignCurrency.code })}
                error={fieldMessage(t, errors, "foreignFees")}
                render={(control) => (
                  <AmountInput
                    {...control}
                    name="foreignFees"
                    currency={foreignCurrency}
                    defaultMinor={transfer?.fees}
                  />
                )}
              />
              <ContributionPegCheck foreignCurrency={foreignCurrency} />
            </>
          ) : null}
          <LabelledField
            label={t("common.optional", { label: t("field.purpose") })}
            render={(control) => (
              <Input {...control} name="purpose" defaultValue={purpose ?? ""} maxLength={200} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("contribution.reference") })}
            render={(control) => (
              <Input {...control} name="reference" defaultValue={reference ?? ""} maxLength={200} />
            )}
          />
        </>
      )}
    </DeskCorrectionForm>
  );
}
