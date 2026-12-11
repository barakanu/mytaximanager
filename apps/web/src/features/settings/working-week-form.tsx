"use client";

import { useLocale, useTranslations } from "next-intl";
import { type BusinessDay, DayKind, type WeekKinds, membersOf } from "@mtm/domain";
import { saveWorkingWeek } from "@/app/actions/declarations";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";
import { WEEKDAYS } from "./weekdays";

/**
 * The fleet's week from a day: for each weekday, whether the driver owes the
 * takings, keeps them, or the motorcycles rest.
 *
 * It opens on the week in force today, from today: a change says from when,
 * so the weeks already worked keep the week they were worked to, and a day
 * ahead is a plan. A week from a day that already starts one corrects it.
 * Every change says why.
 */
export function WorkingWeekForm({
  today,
  kinds,
  suggestedReason,
  fromSetup = false,
}: {
  today: BusinessDay;
  kinds: WeekKinds;
  /** The why already known — setting a new fleet up — offered in the reason field. */
  suggestedReason?: string | undefined;
  /** Opened from getting started: the save returns to the checklist. */
  fromSetup?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();

  return (
    <RecordForm
      action={saveWorkingWeek}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="working-week-form"
    >
      {(errors, params) => (
        <FormGrid>
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          {WEEKDAYS.map(({ field, index }) => (
            <LabelledField
              key={field}
              label={t(`field.${field}`)}
              render={(control) => (
                <EnumSelect
                  {...control}
                  namespace="dayKind"
                  values={membersOf(DayKind)}
                  name={field}
                  defaultValue={kinds[index]}
                  data-testid={`week-${field}`}
                />
              )}
            />
          ))}
          <LabelledField
            label={t("workingWeek.from")}
            hint={t("workingWeek.fromHelp")}
            error={fieldMessage(t, errors, "startsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                plan
                name="startsOn"
                defaultValue={today}
                required
              />
            )}
          />
          <ChangeReasonField error={errors.reason} defaultValue={suggestedReason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
