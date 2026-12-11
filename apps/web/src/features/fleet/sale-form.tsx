"use client";

import { useLocale, useTranslations } from "next-intl";
import { Account, type BusinessDay } from "@mtm/domain";
import { createMotorcycleSale } from "@/app/actions/fleet";
import { RecordForm } from "@/components/domain/record-form";
import { AmountInput } from "@/components/domain/amount-input";
import { AccountSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/** The price a sold motorcycle fetched, received into one of the two accounts. */
export function SaleForm({
  motorcycleId,
  leftServiceOn,
  today,
}: {
  motorcycleId: string;
  leftServiceOn: BusinessDay | null;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  // The day it left, when that day has come: a sale is dated then or after.
  const left = leftServiceOn && leftServiceOn <= today ? leftServiceOn : "";

  return (
    <RecordForm
      action={createMotorcycleSale}
      submitLabel={t("common.save")}
      successLabel={t("sale.recorded")}
      testId={`sale-${motorcycleId}`}
      mintsMutationId
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="motorcycleId" value={motorcycleId} />
          <LabelledField
            label={t("sale.amount")}
            error={fieldMessage(t, errors, "amount")}
            render={(control) => <AmountInput {...control} name="amount" required />}
          />
          {/* Bounded on both sides by what the server will accept: a sale is
              dated the day the motorcycle left the fleet or after, never ahead
              of the fleet's own calendar. */}
          <LabelledField
            label={t("sale.date")}
            error={fieldMessage(t, errors, "date", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                min={left}
                name="date"
                defaultValue={left || today}
                required
              />
            )}
          />
          <LabelledField
            label={t("sale.account")}
            render={(control) => (
              <AccountSelect {...control} name="account" defaultValue={Account.CASH} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.note") })}
            render={(control) => <Input {...control} name="note" maxLength={2000} />}
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}
