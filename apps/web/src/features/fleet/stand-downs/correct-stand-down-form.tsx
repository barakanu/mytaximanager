"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { type BusinessDay, StandDownReason, membersOf } from "@mtm/domain";
import { correctStandDownEntry } from "@/app/actions/declarations";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/** What the correction form is handed of an immobilisation. */
export interface EditableStandDown {
  readonly id: string;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
  readonly reason: StandDownReason;
  readonly notes: string | null;
}

/**
 * Correcting an immobilisation in place, like master data: its days, its
 * reason, its note — and why it changes. An ended one is moved by its last
 * day here; a running one ends through "Remettre en service", which says
 * which day the motorcycle rode again.
 */
export function CorrectStandDownForm({
  standDown,
  today,
}: {
  standDown: EditableStandDown;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [reason, setReason] = useState<StandDownReason>(standDown.reason);

  return (
    <RecordForm
      action={correctStandDownEntry}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId={`correct-stand-down-${standDown.id}`}
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={standDown.id} />
          <LabelledField
            label={t("field.startsOn")}
            error={fieldMessage(t, errors, "startsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                name="startsOn"
                defaultValue={standDown.startsOn}
                required
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("standDown.lastDay") })}
            error={fieldMessage(t, errors, "endsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                name="endsOn"
                defaultValue={standDown.endsOn ?? ""}
              />
            )}
          />
          <LabelledField
            label={t("field.reason")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="standDownReason"
                values={membersOf(StandDownReason)}
                name="reason"
                value={reason}
                onChange={(event) => setReason(event.target.value as StandDownReason)}
              />
            )}
          />
          <LabelledField
            label={
              reason === StandDownReason.OTHER
                ? t("field.notes")
                : t("common.optional", { label: t("field.notes") })
            }
            error={fieldMessage(t, errors, "notes")}
            render={(control) => (
              <Input
                {...control}
                name="notes"
                maxLength={2000}
                defaultValue={standDown.notes ?? ""}
                required={reason === StandDownReason.OTHER}
              />
            )}
          />
          <ChangeReasonField name="changeReason" error={errors.changeReason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
