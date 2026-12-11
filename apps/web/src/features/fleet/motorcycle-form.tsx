"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addMotorcycle } from "@/app/actions/fleet";
import { RecordForm } from "@/components/domain/record-form";
import { DriverSelect, EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { AmountInput } from "@/components/domain/amount-input";
import type { DriverOption } from "@/lib/fleet-options";
import { fieldMessage } from "@/lib/messages";
import { businessDayOrNull, membersOf, MotorcycleStatus, type BusinessDay } from "@mtm/domain";
import { MotorcycleIdentityFields } from "./motorcycle-identity-fields";
import { ContributorField } from "./contributor-field";
import { RecoveredBeforeBooksField } from "./recovered-before-books-field";

/**
 * Adding a motorcycle to the fleet.
 *
 * The statuses offered are those a motorcycle can join the fleet in: a sale is
 * recorded on a motorcycle already there, from its card, where the price has a
 * form to land in. Offered here, "Vendue" registered a motorcycle nobody ever
 * rode and left its proceeds to be remembered.
 *
 * The driver who takes it can be named at once. Without that, every new
 * motorcycle was registered, found again on the screen, and given its rider
 * from a second form with the same date typed a second time.
 *
 * A page of its own, so the save is pinned above the phone's bar: ten fields
 * put the button well under the thumb's resting place otherwise.
 */
export function MotorcycleForm({
  today,
  nextNumber,
  defaultDailyTarget,
  defaultMaintenanceShare,
  drivers,
  partners,
  fromSetup = false,
}: {
  today: BusinessDay;
  nextNumber: number;
  defaultDailyTarget: number;
  defaultMaintenanceShare: number;
  /** Who may take it, each named with the motorcycle they already ride. */
  drivers: readonly DriverOption[];
  /** The capital partners who may be named as having brought it. */
  partners: readonly { readonly id: string; readonly name: string }[];
  /** Opened from getting started: the save returns to the checklist. */
  fromSetup?: boolean;
}) {
  const t = useTranslations();
  // What the service date may not precede, as typed.
  const [acquiredOn, setAcquiredOn] = useState<string>(today);
  // Before the books' first day, the form also asks what it had paid back.
  const [enteredServiceOn, setEnteredServiceOn] = useState<string>(today);
  const locale = useLocale();
  // Each rider named with the motorcycle already ridden, so handing a driver
  // a second motorcycle is a choice made knowingly.
  const riders = drivers.map((driver) => ({
    id: driver.id,
    name:
      driver.motorcycleNumber === null
        ? driver.name
        : t("driver.riding", { name: driver.name, number: driver.motorcycleNumber }),
  }));

  return (
    <RecordForm
      action={addMotorcycle}
      submitLabel={t("common.add")}
      submitIcon="plus"
      actions="sticky"
      testId="add-motorcycle"
    >
      {(errors, params) => (
        <FormGrid>
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          <MotorcycleIdentityFields errors={errors} nextNumber={nextNumber} />
          <LabelledField
            label={t("field.purchasePrice")}
            error={fieldMessage(t, errors, "purchasePrice")}
            render={(control) => <AmountInput {...control} name="purchasePrice" required />}
          />
          {/* Every date is one that has happened, and the date field says so
              to the browser: a purchase dated next month used to go to the
              server and come back as a refusal that named no field. It may
              precede the books: a fleet opens them owning motorcycles bought
              long before. */}
          <LabelledField
            label={t("field.acquiredOn")}
            error={fieldMessage(t, errors, "acquiredOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                name="acquiredOn"
                defaultValue={today}
                onChange={(event) => setAcquiredOn(event.target.value)}
                required
              />
            )}
          />
          <LabelledField
            label={t("field.enteredServiceOn")}
            hint={t("motorcycle.enteredServiceOnHelp")}
            error={fieldMessage(t, errors, "enteredServiceOn", params, locale)}
            // Same default as the acquisition date: left empty, a motorcycle
            // bought to work vanished from the day's entry screen, and nothing
            // there said why.
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                // Never before it was bought (`motorcycles_lifecycle_is_coherent`).
                min={businessDayOrNull(acquiredOn) ?? ""}
                name="enteredServiceOn"
                defaultValue={today}
                onChange={(event) => setEnteredServiceOn(event.target.value)}
              />
            )}
          />
          <RecoveredBeforeBooksField enteredServiceOn={enteredServiceOn} errors={errors} />
          <ContributorField partners={partners} acquiredOn={acquiredOn} errors={errors} />
          <LabelledField
            // Was labelled "En service" — the name of one of its options rather
            // than of the field.
            label={t("field.status")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="motorcycleStatus"
                values={membersOf(MotorcycleStatus).filter((status) => status !== "SOLD")}
                name="status"
                defaultValue="ACTIVE"
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("motorcycle.initialRider") })}
            hint={t("motorcycle.initialRiderHelp")}
            error={fieldMessage(t, errors, "riderId")}
            render={(control) => (
              <DriverSelect
                {...control}
                name="riderId"
                defaultValue=""
                drivers={riders}
                empty="none"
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
                min={0}
                defaultMinor={defaultDailyTarget}
              />
            )}
          />
          <LabelledField
            label={t("field.maintenanceShare")}
            hint={t("motorcycle.maintenanceShareHelp")}
            error={fieldMessage(t, errors, "maintenanceShare")}
            render={(control) => (
              <AmountInput
                {...control}
                name="maintenanceShare"
                min={0}
                defaultMinor={defaultMaintenanceShare}
              />
            )}
          />
        </FormGrid>
      )}
    </RecordForm>
  );
}
