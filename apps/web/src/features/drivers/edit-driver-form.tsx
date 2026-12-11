"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { correctDriver } from "@/app/actions/drivers";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField, Textarea } from "@/components/ui/field";
import { Disclosure } from "@/components/ui/disclosure";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { fieldMessage } from "@/lib/messages";
import { DriverStatus, businessDayOrNull, membersOf, type BusinessDay } from "@mtm/domain";
import { CloseTasksField, type OpenTaskChoice } from "@/features/tasks/close-tasks-field";
import { type LeavingAdvance, LeavingAdvancesField } from "./leaving-advances-field";

export interface EditableDriver {
  id: string;
  name: string;
  phone: string | null;
  status: string;
  joinedOn: BusinessDay;
  leftOn: BusinessDay | null;
  notes: string | null;
}

/**
 * Correcting a driver's record.
 *
 * Marking them as gone has consequences, proposed here rather than done in
 * silence: each advance they still owe, to keep open, write off or collect
 * now, and their open tasks, ticked to be closed with the leaving.
 *
 * Every field the record holds is here, filled with what is stored. The server
 * takes the whole record, so a field that was only carried along — a name in a
 * hidden input, a leaving date defaulting to today, notes absent altogether —
 * was a field every save quietly rewrote. Folded away, and not rendered until
 * opened, like every other correction on the page — unless the page was
 * opened from its "edit" button, in which case the form is what was asked for
 * and stands open from the first paint.
 */
export function EditDriverForm({
  driver,
  today,
  defaultOpen = false,
  leaving = NOTHING_OPEN,
  reauthConfirmed,
}: {
  driver: EditableDriver;
  today: BusinessDay;
  defaultOpen?: boolean;
  /** Whether a write-off chosen at the leaving may leave the password out. */
  reauthConfirmed: boolean;
  /** What they still owe and still have to do, proposed when they leave. */
  leaving?: LeavingFollowUps;
}) {
  const t = useTranslations();
  const summary = t("driver.editTitle", { name: driver.name });
  const form = (
    <EditDriverFields
      driver={driver}
      today={today}
      leaving={leaving}
      reauthConfirmed={reauthConfirmed}
    />
  );

  return defaultOpen ? (
    <Disclosure summary={summary} icon="edit" tone="quiet" defaultOpen>
      {form}
    </Disclosure>
  ) : (
    <LazyDisclosure summary={summary} icon="edit" tone="quiet" testId="edit-driver">
      {form}
    </LazyDisclosure>
  );
}

/** A driver's open advances and open tasks, for the form to propose at their leaving. */
export interface LeavingFollowUps {
  readonly advances: readonly LeavingAdvance[];
  readonly tasks: readonly OpenTaskChoice[];
}

const NOTHING_OPEN: LeavingFollowUps = { advances: [], tasks: [] };

function EditDriverFields({
  driver,
  today,
  leaving,
  reauthConfirmed,
}: {
  driver: EditableDriver;
  today: BusinessDay;
  leaving: LeavingFollowUps;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [status, setStatus] = useState(driver.status);
  // What the leaving day may not precede, as typed (`drivers_period_is_coherent`).
  const [joinedOn, setJoinedOn] = useState<string>(driver.joinedOn);

  return (
    <RecordForm action={correctDriver} submitLabel={t("common.save")} resetOnSuccess={false}>
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={driver.id} />
          <LabelledField
            label={t("driver.name")}
            error={fieldMessage(t, errors, "name")}
            render={(control) => (
              <Input {...control} name="name" defaultValue={driver.name} required maxLength={200} />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("driver.phone") })}
            render={(control) => (
              <Input
                {...control}
                name="phone"
                type="tel"
                defaultValue={driver.phone ?? ""}
                maxLength={200}
              />
            )}
          />
          <LabelledField
            label={t("field.joinedOn")}
            error={fieldMessage(t, errors, "joinedOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                name="joinedOn"
                defaultValue={driver.joinedOn}
                onChange={(event) => setJoinedOn(event.target.value)}
                required
              />
            )}
          />
          <LabelledField
            label={t("field.status")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="driverStatus"
                values={membersOf(DriverStatus)}
                name="status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              />
            )}
          />
          {status === "LEFT" ? (
            <LabelledField
              label={t("field.leftOn")}
              hint={t("driver.leftOnHelp")}
              error={fieldMessage(t, errors, "leftOn", params, locale)}
              render={(control) => (
                <DateField
                  {...control}
                  today={today}
                  min={businessDayOrNull(joinedOn) ?? ""}
                  name="leftOn"
                  required
                  defaultValue={driver.leftOn ?? today}
                />
              )}
            />
          ) : null}
          <LabelledField
            className="sm:col-span-2"
            label={t("common.optional", { label: t("field.notes") })}
            render={(control) => (
              <Textarea
                {...control}
                name="notes"
                defaultValue={driver.notes ?? ""}
                maxLength={2000}
              />
            )}
          />
          {/* The advances whenever they are gone: kept open unless chosen,
              so a later correction changes nothing by itself. The tasks only
              when this save is the leaving, since the box stands ticked. */}
          {status === "LEFT" ? (
            <LeavingAdvancesField
              advances={leaving.advances}
              errors={errors}
              params={params}
              reauthConfirmed={reauthConfirmed}
            />
          ) : null}
          {status === "LEFT" && driver.status !== "LEFT" ? (
            <CloseTasksField tasks={leaving.tasks} />
          ) : null}
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
