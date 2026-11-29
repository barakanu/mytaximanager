"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { replaceDriver } from "@/app/actions/fleet";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { DriverSelect, MotorcycleSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { LabelledField } from "@/components/ui/field";
import { Notice } from "@/components/ui/page";
import { driverName } from "@/lib/names";
import type { DriverOption, MotorcycleOption } from "@/lib/fleet-options";
import { fieldMessage } from "@/lib/messages";
import type { BusinessDay } from "@mtm/domain";

/**
 * Putting a driver on a motorcycle, or handing it over to them.
 *
 * One form for both, because the manager thinks "Lise takes moto 3 from
 * today", not "end Emmy's assignment yesterday, then create Lise's". Each
 * motorcycle names its rider, so what the form is about to do is on screen
 * before it is submitted; the service reads the rider again under a lock.
 *
 * Opened from a motorcycle's page, the motorcycle is already chosen; opened
 * from a driver's page, the driver is. Either way the other side is the one
 * choice left to make.
 *
 * Both selects are the shared ones: each motorcycle is named with its rider,
 * which is the point of the form, and each driver with the motorcycle they
 * already ride — the empty line is the catalogue's, not a typed dash.
 */
export function AssignmentForm({
  today,
  from = today,
  motorcycles,
  drivers,
  motorcycle: fixed,
  driver: fixedDriver,
  testId = "assign-driver",
}: {
  today: BusinessDay;
  /** The day the ride starts on unless the manager says otherwise: today by default. */
  from?: BusinessDay;
  motorcycles: readonly MotorcycleOption[];
  drivers: readonly DriverOption[];
  /** The one motorcycle this form hands over, when opened from its page. */
  motorcycle?: MotorcycleOption;
  /** The one driver this form puts on a motorcycle, when opened from their page. */
  driver?: DriverOption;
  testId?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [chosenId, setChosenId] = useState(fixed?.id ?? "");
  // The motorcycle a fixed driver already rides is not one they can take over.
  const offered = fixedDriver
    ? motorcycles.filter((item) => item.riderId !== fixedDriver.id)
    : motorcycles;
  const chosen = fixed ?? offered.find((item) => item.id === chosenId) ?? null;
  // The rider already on it is not a replacement for themselves.
  const choices = (
    fixedDriver ? [fixedDriver] : drivers.filter((driver) => driver.id !== chosen?.riderId)
  ).map((driver) => ({
    id: driver.id,
    name:
      driver.motorcycleNumber === null
        ? driver.name
        : t("driver.riding", { name: driver.name, number: driver.motorcycleNumber }),
  }));
  const impossible = (!fixed && offered.length === 0) || choices.length === 0;

  return (
    <RecordForm
      action={replaceDriver}
      // A verb, like every other submit: "Affectation" named the form, not
      // what the button does.
      submitLabel={chosen?.rider != null ? t("driver.replace") : t("driver.assign")}
      testId={testId}
    >
      {(errors, params) => (
        <div className="grid gap-4">
          {impossible ? <Notice tone="info">{t("driver.assignNeedsBoth")}</Notice> : null}
          {fixed ? (
            <input type="hidden" name="motorcycleId" value={fixed.id} />
          ) : (
            <LabelledField
              label={t("motorcycle.one")}
              error={fieldMessage(t, errors, "motorcycleId")}
              render={(control) => (
                <MotorcycleSelect
                  {...control}
                  name="motorcycleId"
                  required
                  value={chosenId}
                  onChange={(event) => setChosenId(event.target.value)}
                  motorcycles={offered}
                  empty="choose"
                />
              )}
            />
          )}
          {fixedDriver ? (
            <input type="hidden" name="driverId" value={fixedDriver.id} />
          ) : (
            <LabelledField
              label={chosen?.rider != null ? t("driver.newRider") : t("driver.one")}
              error={fieldMessage(t, errors, "driverId")}
              render={(control) => (
                <DriverSelect
                  {...control}
                  name="driverId"
                  required
                  defaultValue=""
                  drivers={choices}
                  empty="choose"
                />
              )}
            />
          )}
          <LabelledField
            label={t("driver.assignedFrom")}
            error={fieldMessage(t, errors, "startsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                name="startsOn"
                defaultValue={from}
                required
              />
            )}
          />
          {chosen?.rider != null ? (
            <Notice tone="info" role="status">
              {t("driver.replaceNotice", { name: driverName(chosen.rider, t) })}
            </Notice>
          ) : null}
          <ChangeReasonField error={errors.reason} />
        </div>
      )}
    </RecordForm>
  );
}
