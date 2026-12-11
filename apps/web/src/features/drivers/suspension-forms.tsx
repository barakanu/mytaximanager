"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import {
  correctSuspensionEntry,
  declareSuspensionEntry,
  endSuspensionEntry,
} from "@/app/actions/declarations";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * The three forms of a driver's suspension:
 * suspending them from a day, lifting it on its last day, and correcting one
 * in place with a reason. The void is the shared `VoidPeriodForm`.
 */

/** A suspension as its correction form is handed it. */
export interface EditableSuspension {
  readonly id: string;
  readonly startsOn: BusinessDay;
  readonly endsOn: BusinessDay | null;
  readonly notes: string | null;
}

/** Keeps a driver off duty from a day, until a last day when it is known. */
export function DeclareSuspensionForm({
  driverId,
  today,
}: {
  driverId: string;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <RecordForm
      action={declareSuspensionEntry}
      submitLabel={t("suspension.declare")}
      successLabel={t("suspension.declared")}
      testId="declare-suspension"
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="driverId" value={driverId} />
          <PeriodFields errors={errors} params={params} locale={locale} today={today} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** Lifts a running suspension: its last day, a fact that asks no reason. */
export function LiftSuspensionForm({
  suspension,
  today,
}: {
  suspension: Pick<EditableSuspension, "id" | "startsOn">;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <RecordForm
      action={endSuspensionEntry}
      submitLabel={t("suspension.lift")}
      successLabel={t("suspension.lifted")}
      resetOnSuccess={false}
      testId="lift-suspension"
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={suspension.id} />
          <LabelledField
            label={t("suspension.lastDay")}
            hint={t("suspension.lastDayHelp")}
            error={fieldMessage(t, errors, "endsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                min={suspension.startsOn}
                name="endsOn"
                defaultValue={today}
                required
              />
            )}
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** Corrects a suspension's days and note in place, and says why. */
export function CorrectSuspensionForm({
  suspension,
  today,
}: {
  suspension: EditableSuspension;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <RecordForm
      action={correctSuspensionEntry}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId={`correct-suspension-${suspension.id}`}
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={suspension.id} />
          <PeriodFields
            errors={errors}
            params={params}
            locale={locale}
            today={today}
            initial={suspension}
          />
          <ChangeReasonField name="changeReason" error={errors.changeReason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** A suspension's first day, optional last day and note, as both its forms ask them. */
function PeriodFields({
  errors,
  params,
  locale,
  today,
  initial,
}: {
  errors: Record<string, string>;
  params: Record<string, string | number>;
  locale: string;
  today: BusinessDay;
  initial?: EditableSuspension;
}) {
  const t = useTranslations();
  return (
    <>
      <LabelledField
        label={t("suspension.from")}
        error={fieldMessage(t, errors, "startsOn", params, locale)}
        render={(control) => (
          <DateField
            {...control}
            today={today}
            name="startsOn"
            defaultValue={initial?.startsOn ?? today}
            required
          />
        )}
      />
      <LabelledField
        label={t("common.optional", { label: t("suspension.lastDay") })}
        error={fieldMessage(t, errors, "endsOn", params, locale)}
        render={(control) => (
          <DateField
            {...control}
            today={today}
            name="endsOn"
            defaultValue={initial?.endsOn ?? ""}
          />
        )}
      />
      <LabelledField
        className="sm:col-span-2"
        label={t("common.optional", { label: t("field.notes") })}
        error={fieldMessage(t, errors, "notes")}
        render={(control) => (
          <Input {...control} name="notes" maxLength={2000} defaultValue={initial?.notes ?? ""} />
        )}
      />
    </>
  );
}
