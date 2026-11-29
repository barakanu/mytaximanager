"use client";

import { useLocale, useTranslations } from "next-intl";
import { addDriver } from "@/app/actions/drivers";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { MotorcycleSelect } from "@/components/domain/selects";
import { Checkbox, Input, LabelledField } from "@/components/ui/field";
import type { MotorcycleOption } from "@/lib/fleet-options";
import { fieldMessage } from "@/lib/messages";
import type { BusinessDay } from "@mtm/domain";

/**
 * Adding a driver to the roster.
 *
 * The motorcycle they take can be named at once, each one shown with whoever
 * rides it today so a choice that the database will refuse as an overlap is
 * made knowingly. Without that, every new driver was registered, found again on
 * the screen, and put on their motorcycle from a second form. The select keeps
 * its own options for that reason: the shared one names a motorcycle by its
 * number alone.
 *
 * A page of its own, so the save is pinned above the phone's bar.
 */
export function DriverForm({
  today,
  motorcycles,
  fromSetup = false,
}: {
  today: BusinessDay;
  /** What they may take, each named with today's rider. */
  motorcycles: readonly MotorcycleOption[];
  /** Opened from getting started: the save returns to the checklist. */
  fromSetup?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <RecordForm
      action={addDriver}
      submitLabel={t("common.add")}
      submitIcon="plus"
      actions="sticky"
      testId="add-driver"
    >
      {(errors, params) => (
        <div className="grid gap-4">
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          {/* A name of nothing but spaces clears the browser's own `required`
              and is refused by the schema, so the refusal is bound here — this
              form used to render none at all. */}
          <LabelledField
            label={t("driver.name")}
            error={fieldMessage(t, errors, "name")}
            render={(control) => <Input {...control} name="name" required maxLength={200} />}
          />
          <LabelledField
            label={t("common.optional", { label: t("driver.phone") })}
            render={(control) => <Input {...control} name="phone" type="tel" maxLength={200} />}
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
                defaultValue={today}
                required
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("driver.initialMotorcycle") })}
            hint={t("driver.initialMotorcycleHelp")}
            error={fieldMessage(t, errors, "motorcycleId")}
            render={(control) => (
              <MotorcycleSelect
                {...control}
                name="motorcycleId"
                defaultValue=""
                motorcycles={motorcycles}
                empty="none"
              />
            )}
          />
          <Checkbox name="hasLicence" label={t("field.hasLicence")} />
        </div>
      )}
    </RecordForm>
  );
}
