"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { saveActivityStart } from "@/app/actions/activity";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * The business's first day, which every calendar stops at.
 *
 * It moves earlier freely, for books typed in after the fact, and later only
 * as far as the earliest fact already recorded: the field's ceiling is that
 * day, or today on empty books, and the writer refuses past it anyway. The
 * field has no floor of its own — it is the floor.
 */
export function ActivityStartForm({
  activityStartsOn,
  latest,
  today,
}: {
  activityStartsOn: BusinessDay;
  /** The earliest fact recorded, or today when there is none: the latest day allowed. */
  latest: BusinessDay;
  today: BusinessDay;
}) {
  const t = useTranslations();
  const locale = useLocale();

  return (
    <RecordForm
      action={saveActivityStart}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="activity-start-form"
    >
      {(errors, params) => (
        <FormGrid>
          <LabelledField
            label={t("field.activityStartsOn")}
            error={fieldMessage(t, errors, "activityStartsOn", params, locale)}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                beforeActivity
                max={latest}
                name="activityStartsOn"
                defaultValue={activityStartsOn}
                required
                data-testid="activity-starts-on"
              />
            )}
          />
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
