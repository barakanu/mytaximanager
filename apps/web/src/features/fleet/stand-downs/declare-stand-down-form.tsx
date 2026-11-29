"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { type BusinessDay, StandDownReason, membersOf } from "@mtm/domain";
import { declareStandDownEntry } from "@/app/actions/declarations";
import { RecordForm } from "@/components/domain/record-form";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { Checkbox, FormGrid, Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * Taking a motorcycle off the road from a day: at the garage, in for a
 * service, waiting for its papers, after an accident.
 *
 * What follows from it is on the form, ticked, and never done in silence: the
 * task that follows it up — "Réparer la moto 3" — opened with it, in the same
 * transaction. The title follows the reason until the manager unticks the
 * box, and is sent as it reads.
 *
 * From the motorcycle's page the first day is chosen; from the day's screen
 * it is the day on screen (`day`), and the form says only why.
 */
export function DeclareStandDownForm({
  motorcycle,
  today,
  day,
  reason: initialReason = StandDownReason.REPAIR,
  testId = "declare-stand-down",
}: {
  motorcycle: { readonly id: string; readonly number: number };
  today: BusinessDay;
  /** The first day, fixed: the day's screen declares from the day it shows. */
  day?: BusinessDay;
  reason?: StandDownReason;
  testId?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [reason, setReason] = useState<StandDownReason>(initialReason);
  const taskTitle = t("standDown.taskTitle", { reason, number: motorcycle.number });

  return (
    <RecordForm
      action={declareStandDownEntry}
      submitLabel={t("standDown.declare")}
      successLabel={t("standDown.declared")}
      testId={testId}
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="motorcycleId" value={motorcycle.id} />
          {day ? (
            <input type="hidden" name="startsOn" value={day} />
          ) : (
            <LabelledField
              label={t("standDown.from")}
              error={fieldMessage(t, errors, "startsOn", params, locale)}
              render={(control) => (
                <DateField
                  {...control}
                  today={today}
                  name="startsOn"
                  defaultValue={today}
                  required
                />
              )}
            />
          )}
          <LabelledField
            label={t("field.reason")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="standDownReason"
                values={membersOf(StandDownReason)}
                name="reason"
                value={reason}
                data-testid="stand-down-reason"
                onChange={(event) => setReason(event.target.value as StandDownReason)}
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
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
                required={reason === StandDownReason.OTHER}
              />
            )}
          />
          <input type="hidden" name="taskTitle" value={taskTitle} />
          <Checkbox
            className="sm:col-span-2"
            name="openTask"
            defaultChecked
            label={t("standDown.openTask", { title: taskTitle })}
            hint={t("standDown.declareHelp")}
            data-testid="stand-down-open-task"
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}
