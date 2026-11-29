"use client";

import { useTranslations } from "next-intl";
import { createContribution } from "@/app/actions/capital";
import { RecordForm } from "@/components/domain/record-form";
import { AmountInput } from "@/components/domain/amount-input";
import { PartnerSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import type { BusinessDay } from "@mtm/domain";
import { ContributionPegCheck } from "@/features/capital/contribution-peg-check";
import { fieldMessage } from "@/lib/messages";

/**
 * Money a partner puts in, on its own page.
 *
 * The caret starts where the first decision is. A partner recording their own
 * apport has no partner to choose, so it starts in the amount; a manager
 * recording for one of them chooses the partner first, and the amount comes
 * after — an amount typed before the name is an amount that goes to the
 * partner the list happened to open on.
 */
export function ContributionForm({
  today,
  partners,
  defaultPartnerId,
  foreignCurrency,
  fromSetup = false,
}: {
  today: BusinessDay;
  partners: readonly { id: string; name: string }[];
  defaultPartnerId?: string | undefined;
  foreignCurrency: { code: string; minorUnitExponent: number } | null;
  fromSetup?: boolean;
}) {
  const t = useTranslations();
  const partnerChosen = defaultPartnerId !== undefined;

  return (
    <RecordForm
      action={createContribution}
      submitLabel={t("common.save")}
      successLabel={t("contribution.recorded")}
      testId="add-contribution"
      actions="sticky"
      mintsMutationId
    >
      {(errors) => (
        <FormGrid>
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          <LabelledField
            label={t("field.date")}
            error={fieldMessage(t, errors, "date")}
            render={(control) => (
              <DateField {...control} name="date" today={today} defaultValue={today} required />
            )}
          />
          <LabelledField
            label={t("contribution.partner")}
            render={(control) => (
              <PartnerSelect
                {...control}
                name="partnerId"
                partners={partners}
                required
                defaultValue={defaultPartnerId ?? ""}
                autoFocus={!partnerChosen}
              />
            )}
          />
          <LabelledField
            label={t("contribution.amount")}
            hint={t("contribution.amountHelp")}
            error={fieldMessage(t, errors, "amount")}
            render={(control) => (
              <AmountInput {...control} name="amount" required autoFocus={partnerChosen} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("contribution.reference") })}
            render={(control) => <Input {...control} name="reference" maxLength={200} />}
          />
          {foreignCurrency ? (
            <>
              {/* A transfer of nothing is not a transfer, and the schema now
                  refuses one on the field it was typed in rather than letting
                  the database answer with a conflict. Both fields carry their
                  refusal, or that refusal has nowhere to appear and pressing
                  save does nothing at all. */}
              <LabelledField
                label={t("contribution.foreignAmount", { currency: foreignCurrency.code })}
                error={fieldMessage(t, errors, "foreignAmount")}
                render={(control) => (
                  <AmountInput {...control} name="foreignAmount" currency={foreignCurrency} />
                )}
              />
              <LabelledField
                label={t("contribution.foreignFees", { currency: foreignCurrency.code })}
                error={fieldMessage(t, errors, "foreignFees")}
                render={(control) => (
                  <AmountInput {...control} name="foreignFees" currency={foreignCurrency} />
                )}
              />
              <ContributionPegCheck foreignCurrency={foreignCurrency} />
            </>
          ) : null}
          <LabelledField
            className="sm:col-span-2"
            label={t("common.optional", { label: t("field.purpose") })}
            render={(control) => <Input {...control} name="purpose" maxLength={200} />}
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}
