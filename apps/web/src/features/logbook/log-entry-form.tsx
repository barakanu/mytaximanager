"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  LOG_ENTRY_KINDS,
  MAX_LOG_ENTRY_TEXT,
  type BusinessDay,
  type LogEntryKind,
} from "@mtm/domain";
import { correctLogEntry, saveLogEntry } from "@/app/actions/logbook";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { DriverSelect, EnumSelect, MotorcycleSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, LabelledField, Textarea } from "@/components/ui/field";
import { driverName } from "@/lib/names";
import { fieldMessage } from "@/lib/messages";

/** What the form knows about the note it writes or corrects. */
export interface LogEntryFormValues {
  readonly day: BusinessDay;
  readonly kind: LogEntryKind;
  readonly text: string;
  readonly motorcycleId: string | null;
  readonly driverId: string | null;
}

/**
 * Writing a note down, or correcting one.
 *
 * The same fields either way: the day it is about, what kind of thing it is,
 * which motorcycle and which driver it concerns — neither, for the fleet —
 * and the note itself. A new note opens with the caret in the text, because
 * that is what the manager came to type; the day and the subjects arrive
 * pre-filled from wherever the form was opened (a motorcycle's page, a day).
 * A new note is a page of its own, so its save is pinned above the phone's
 * bar; a correction sits folded on the note's page, in flow.
 *
 * A correction carries the note's id and the reason every master-data change
 * carries, and keeps its fields after a save: the page it sits on is the
 * note's own, and the form should still show what was just written.
 */
export function LogEntryForm({
  today,
  values,
  entryId,
  motorcycles,
  drivers,
}: {
  today: BusinessDay;
  values: LogEntryFormValues;
  /** The note being corrected; absent for a new one. */
  entryId?: string;
  motorcycles: readonly { readonly id: string; readonly number: number }[];
  drivers: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const correcting = entryId !== undefined;
  // An anonymised driver is named by the role, not by the empty string the
  // record now holds; the shared select prints names as it is handed them.
  const named = drivers.map((driver) => ({ id: driver.id, name: driverName(driver.name, t) }));

  return (
    <RecordForm
      action={correcting ? correctLogEntry : saveLogEntry}
      submitLabel={t("common.save")}
      actions={correcting ? "inline" : "sticky"}
      resetOnSuccess={false}
      successLabel={correcting ? t("logbook.updated") : t("logbook.saved")}
      testId={correcting ? "log-entry-edit" : "log-entry-new"}
    >
      {(errors, params) => (
        <FormGrid>
          {correcting ? <input type="hidden" name="id" value={entryId} /> : null}
          <LabelledField
            label={t("field.day")}
            error={fieldMessage(t, errors, "day", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                name="day"
                defaultValue={values.day}
                required
                data-testid="log-entry-day"
              />
            )}
          />
          <LabelledField
            label={t("field.kind")}
            error={fieldMessage(t, errors, "kind")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="logEntryKind"
                values={LOG_ENTRY_KINDS}
                name="kind"
                defaultValue={values.kind}
                required
              />
            )}
          />
          <LabelledField
            label={t("motorcycle.one")}
            error={fieldMessage(t, errors, "motorcycleId")}
            render={(control) => (
              <MotorcycleSelect
                {...control}
                name="motorcycleId"
                defaultValue={values.motorcycleId ?? ""}
                motorcycles={motorcycles}
                empty="wholeFleet"
              />
            )}
          />
          <LabelledField
            label={t("driver.one")}
            error={fieldMessage(t, errors, "driverId")}
            render={(control) => (
              <DriverSelect
                {...control}
                name="driverId"
                defaultValue={values.driverId ?? ""}
                drivers={named}
                empty="none"
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("field.text")}
            error={fieldMessage(t, errors, "text")}
            render={(control) => (
              <Textarea
                {...control}
                name="text"
                defaultValue={values.text}
                required
                maxLength={MAX_LOG_ENTRY_TEXT}
                rows={6}
                // The one field a new note is opened for. A correction sits
                // folded on the note's page, and focus at load would unfold
                // nothing and steal the caret from the page.
                autoFocus={!correcting}
                data-testid="log-entry-text"
              />
            )}
          />
          {correcting ? <ChangeReasonField error={errors.reason} /> : null}
        </FormGrid>
      )}
    </RecordForm>
  );
}
