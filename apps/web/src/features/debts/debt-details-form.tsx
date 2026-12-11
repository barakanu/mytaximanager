"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { completeDebtDetails } from "@/app/actions/debts";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { Input, LabelledField } from "@/components/ui/field";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";

/**
 * The two facts about a debt that move no money: when it falls due, and what
 * it is for. Completed from the debt's page, with the reason every master-data
 * change carries.
 */
export function DebtDetailsForm({
  debtId,
  today,
  contractedOn,
  dueOn,
  description,
}: {
  debtId: string;
  /** The fleet's today, which every `DateField` is told even for a plan. */
  today: BusinessDay;
  /** The day the debt was contracted: nothing falls due before it. */
  contractedOn: BusinessDay;
  dueOn: BusinessDay | null;
  description: string | null;
}) {
  const t = useTranslations();

  return (
    <LazyDisclosure testId="debt-details" summary={t("debt.editDetails")} tone="quiet" icon="edit">
      <RecordForm
        action={completeDebtDetails}
        submitLabel={t("common.save")}
        successLabel={t("debt.detailsUpdated")}
      >
        {(errors) => (
          <div className="flex flex-col gap-3">
            <input type="hidden" name="id" value={debtId} />
            <LabelledField
              label={t("common.optional", { label: t("field.dueOn") })}
              hint={t("debt.dueOnHelp")}
              render={(control) => (
                <DateField
                  {...control}
                  name="dueOn"
                  today={today}
                  plan
                  min={contractedOn}
                  defaultValue={dueOn ?? ""}
                />
              )}
            />
            <LabelledField
              label={t("common.optional", { label: t("field.description") })}
              render={(control) => (
                <Input
                  {...control}
                  name="description"
                  defaultValue={description ?? ""}
                  maxLength={2000}
                />
              )}
            />
            <ChangeReasonField error={errors.reason} />
          </div>
        )}
      </RecordForm>
    </LazyDisclosure>
  );
}
