"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { returnToServiceEntry } from "@/app/actions/declarations";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { Checkbox, FormGrid, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * A motorcycle back on the road: the first day it rode again, which ends its
 * immobilisation the day before — or voids it, when that is the day it began.
 *
 * The task that followed it up is offered to be marked done with it, ticked:
 * named when the page knows it, said generally on the day's screen, which
 * does not carry it. Both happen in one transaction, or neither.
 *
 * From the motorcycle's page the day is chosen; from the day's screen it is
 * the day on screen ("Elle a roulé"), and the form is one confirmation.
 */
export function ReturnToServiceForm({
  standDownId,
  since,
  today,
  day,
  task,
  submitLabel,
  testId = "return-to-service",
}: {
  standDownId: string;
  /** Its first day: the earliest the motorcycle can have ridden again. */
  since: BusinessDay;
  today: BusinessDay;
  /** The day it rode, fixed: the day's screen answers for the day it shows. */
  day?: BusinessDay;
  /** Its open follow-up task, when the page knows it; `undefined` when it does not. */
  task?: { readonly title: string } | null;
  submitLabel?: string;
  testId?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();

  return (
    <RecordForm
      action={returnToServiceEntry}
      submitLabel={submitLabel ?? t("standDown.returnToService")}
      successLabel={t("standDown.returned")}
      resetOnSuccess={false}
      testId={testId}
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={standDownId} />
          {day ? (
            <input type="hidden" name="backOn" value={day} />
          ) : (
            <LabelledField
              label={t("standDown.backOn")}
              hint={t("standDown.backOnHelp")}
              error={fieldMessage(t, errors, "backOn", params, locale)}
              render={(control) => (
                <DateField
                  {...control}
                  today={today}
                  min={since}
                  name="backOn"
                  defaultValue={today}
                  required
                />
              )}
            />
          )}
          {task === null ? null : (
            <Checkbox
              className="sm:col-span-2"
              name="completeTask"
              defaultChecked
              label={
                task
                  ? t("standDown.completeTask", { title: task.title })
                  : t("standDown.completeAnyTask")
              }
              data-testid="complete-stand-down-task"
            />
          )}
        </FormGrid>
      )}
    </RecordForm>
  );
}
