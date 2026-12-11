"use client";

import { useTranslations } from "next-intl";
import { Account, type BusinessDay } from "@mtm/domain";
import { createPayout } from "@/app/actions/capital";
import { RecordForm } from "@/components/domain/record-form";
import { AmountInput } from "@/components/domain/amount-input";
import { AccountSelect, PartnerSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * Money paid out to a partner, from one of the two accounts.
 *
 * The manager's act, always for somebody else, so the caret starts on the
 * partner: who is being paid is the first decision, and an amount typed before
 * the name is an amount that goes to whoever the list opened on.
 */
export function PayoutForm({
  today,
  partners,
}: {
  today: BusinessDay;
  partners: readonly { id: string; name: string }[];
}) {
  const t = useTranslations();

  return (
    <RecordForm
      action={createPayout}
      submitLabel={t("common.save")}
      successLabel={t("payout.recorded")}
      testId="add-payout"
      actions="sticky"
      mintsMutationId
    >
      {(errors) => (
        <FormGrid>
          <LabelledField
            label={t("field.date")}
            error={fieldMessage(t, errors, "date")}
            render={(control) => (
              <DateField {...control} name="date" today={today} defaultValue={today} required />
            )}
          />
          <LabelledField
            label={t("payout.partner")}
            render={(control) => (
              <PartnerSelect
                {...control}
                name="partnerId"
                partners={partners}
                required
                defaultValue=""
                autoFocus
              />
            )}
          />
          <LabelledField
            label={t("payout.amount")}
            error={fieldMessage(t, errors, "amount")}
            render={(control) => <AmountInput {...control} name="amount" required />}
          />
          {/* Not `sale.account`, which reads "received into": this money is
              going out, and the label said the opposite of what the field does. */}
          <LabelledField
            label={t("payout.paidFrom")}
            render={(control) => (
              <AccountSelect {...control} name="account" defaultValue={Account.CASH} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("payout.reference") })}
            render={(control) => <Input {...control} name="reference" maxLength={200} />}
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
