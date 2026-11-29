"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { correctMotorcycle } from "@/app/actions/fleet";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, LabelledField, Textarea } from "@/components/ui/field";
import { AmountInput } from "@/components/domain/amount-input";
import { Disclosure } from "@/components/ui/disclosure";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { fieldMessage } from "@/lib/messages";
import { businessDayOrNull, membersOf, MotorcycleStatus, type BusinessDay } from "@mtm/domain";
import { CloseTasksField, type OpenTaskChoice } from "@/features/tasks/close-tasks-field";
import { MotorcycleIdentityFields } from "./motorcycle-identity-fields";
import { ContributorField } from "./contributor-field";
import { RecoveredBeforeBooksField } from "./recovered-before-books-field";

/**
 * Changing a motorcycle already in the fleet.
 *
 * Everything is editable, including the daily target: a machine that has been
 * rebuilt, or moved to a quieter route, is worth a different amount per day, and
 * a fleet whose parameters cannot follow reality produces a shortfall figure
 * nobody believes. A new target and share apply from the day the form says,
 * today unless the manager picks another (the motorcycle's terms are dated):
 * the days before it keep what was asked of them, a day ahead is a plan, and
 * every revenue row froze its own split at the moment it was recorded.
 *
 * Being at the garage is not a status here: it is a stand-down, declared
 * with its days, and the status says only whether the motorcycle is still the
 * fleet's.
 *
 * Selling starts here. Choosing "Vendue" makes the day it left the fleet
 * required and offers today for it — the schema refuses a sale with no exit
 * date, and the refusal used to arrive after the fact. The field stays for the
 * other statuses too, optional: a motorcycle written off or stolen leaves the
 * fleet without a sale, and this is the one place that says when.
 *
 * Taking it out of the fleet has consequences, proposed here rather than done
 * in silence: its open tasks are listed, ticked to be closed with it.
 *
 * Folded away behind a summary, and not even rendered until it is opened,
 * because the common visit to the page is to read the motorcycle, not to
 * rewrite it — unless the page was opened from its "edit" button, in which
 * case the form is what was asked for and stands open from the first paint.
 */
export function EditMotorcycleForm({
  motorcycle,
  today,
  defaultOpen = false,
  openTasks = [],
  partners = [],
}: {
  motorcycle: EditableMotorcycle;
  today: BusinessDay;
  defaultOpen?: boolean;
  /** Its open tasks, proposed for closing when it leaves the fleet. */
  openTasks?: readonly OpenTaskChoice[];
  /** The capital partners who may be named as having brought it. */
  partners?: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = useTranslations();
  const summary = t("motorcycle.editTitle", { number: motorcycle.number });
  const form = (
    <EditMotorcycleFields
      motorcycle={motorcycle}
      today={today}
      openTasks={openTasks}
      partners={partners}
    />
  );

  return defaultOpen ? (
    <Disclosure summary={summary} icon="edit" tone="quiet" defaultOpen>
      {form}
    </Disclosure>
  ) : (
    <LazyDisclosure
      summary={summary}
      icon="edit"
      tone="quiet"
      testId={`edit-motorcycle-${motorcycle.number}`}
    >
      {form}
    </LazyDisclosure>
  );
}

function EditMotorcycleFields({
  motorcycle,
  today,
  openTasks,
  partners,
}: {
  motorcycle: EditableMotorcycle;
  today: BusinessDay;
  openTasks: readonly OpenTaskChoice[];
  partners: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [status, setStatus] = useState<string>(motorcycle.status);
  const [leftServiceOn, setLeftServiceOn] = useState<string>(motorcycle.leftServiceOn ?? "");
  // What each later date may not precede, as typed: service after purchase,
  // leaving after both (`motorcycles_lifecycle_is_coherent`).
  const [acquiredOn, setAcquiredOn] = useState<string>(motorcycle.acquiredOn);
  const [enteredServiceOn, setEnteredServiceOn] = useState<string>(
    motorcycle.enteredServiceOn ?? "",
  );
  const sold = status === "SOLD";

  return (
    <RecordForm action={correctMotorcycle} submitLabel={t("common.save")} resetOnSuccess={false}>
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={motorcycle.id} />

          <MotorcycleIdentityFields errors={errors} motorcycle={motorcycle} />
          <LabelledField
            label={t("field.status")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="motorcycleStatus"
                values={membersOf(MotorcycleStatus)}
                name="status"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  // The obvious answer, offered rather than demanded: a
                  // motorcycle is usually marked sold the day it goes.
                  if (event.target.value === "SOLD" && leftServiceOn === "") {
                    setLeftServiceOn(today);
                  }
                }}
              />
            )}
          />
          <LabelledField
            label={t("field.purchasePrice")}
            error={fieldMessage(t, errors, "purchasePrice")}
            render={(control) => (
              <AmountInput
                {...control}
                name="purchasePrice"
                defaultMinor={motorcycle.purchasePrice}
                required
              />
            )}
          />
          <LabelledField
            label={t("field.acquiredOn")}
            error={fieldMessage(t, errors, "acquiredOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                name="acquiredOn"
                defaultValue={motorcycle.acquiredOn}
                onChange={(event) => setAcquiredOn(event.target.value)}
                required
              />
            )}
          />
          <LabelledField
            label={t("field.enteredServiceOn")}
            hint={t("motorcycle.enteredServiceOnHelp")}
            error={fieldMessage(t, errors, "enteredServiceOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                min={businessDayOrNull(acquiredOn) ?? ""}
                name="enteredServiceOn"
                defaultValue={motorcycle.enteredServiceOn ?? ""}
                onChange={(event) => setEnteredServiceOn(event.target.value)}
              />
            )}
          />
          <RecoveredBeforeBooksField
            enteredServiceOn={enteredServiceOn}
            defaultMinor={motorcycle.recoveredBeforeBooks}
            errors={errors}
          />
          <ContributorField
            partners={partners}
            acquiredOn={acquiredOn}
            stored={motorcycle.contributedById}
            errors={errors}
          />
          <LabelledField
            label={
              sold
                ? t("field.leftServiceOn")
                : t("common.optional", { label: t("field.leftServiceOn") })
            }
            hint={t("motorcycle.leftServiceOnHelp")}
            error={fieldMessage(t, errors, "leftServiceOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                min={businessDayOrNull(enteredServiceOn) ?? businessDayOrNull(acquiredOn) ?? ""}
                name="leftServiceOn"
                value={leftServiceOn}
                onChange={(event) => setLeftServiceOn(event.target.value)}
                required={sold}
                data-testid={`left-service-${motorcycle.number}`}
              />
            )}
          />
          <LabelledField
            label={t("field.dailyTarget")}
            error={fieldMessage(t, errors, "dailyTarget")}
            render={(control) => (
              <AmountInput
                {...control}
                name="dailyTarget"
                defaultMinor={motorcycle.dailyTarget}
                required
                data-testid={`daily-target-${motorcycle.number}`}
              />
            )}
          />
          <LabelledField
            label={t("field.maintenanceShare")}
            error={fieldMessage(t, errors, "maintenanceShare")}
            render={(control) => (
              <AmountInput
                {...control}
                name="maintenanceShare"
                defaultMinor={motorcycle.maintenanceShare}
                required
              />
            )}
          />
          <LabelledField
            label={t("motorcycle.termsFrom")}
            hint={t("motorcycle.termsFromHelp")}
            error={fieldMessage(t, errors, "termsFrom", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                plan
                min={motorcycle.acquiredOn}
                name="termsFrom"
                defaultValue={today}
                required
                data-testid={`terms-from-${motorcycle.number}`}
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("field.notes")}
            render={(control) => (
              <Textarea
                {...control}
                name="notes"
                defaultValue={motorcycle.notes ?? ""}
                maxLength={2000}
              />
            )}
          />
          {/* Only when this save takes it out of the fleet: the box stands
              ticked, and a later correction must not close anything by itself. */}
          {motorcycle.leftServiceOn === null && leftServiceOn !== "" ? (
            <CloseTasksField tasks={openTasks} />
          ) : null}
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

export interface EditableMotorcycle {
  readonly id: string;
  readonly number: number;
  readonly make: string;
  readonly model: string | null;
  readonly plate: string | null;
  readonly status: MotorcycleStatus;
  readonly acquiredOn: BusinessDay;
  readonly enteredServiceOn: BusinessDay | null;
  readonly leftServiceOn: BusinessDay | null;
  readonly purchasePrice: number;
  readonly recoveredBeforeBooks: number;
  readonly contributedById: string | null;
  readonly dailyTarget: number;
  readonly maintenanceShare: number;
  readonly notes: string | null;
}
