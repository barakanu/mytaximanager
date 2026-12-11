"use client";

import { useLocale, useTranslations } from "next-intl";
import { endAssignment } from "@/app/actions/drivers";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { DateField } from "@/components/ui/date-field";
import { LabelledField } from "@/components/ui/field";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { fieldMessage } from "@/lib/messages";
import type { BusinessDay } from "@mtm/domain";

/**
 * Taking a driver off a motorcycle, or correcting the day it happened.
 *
 * The date is asked for rather than assumed to be today: an assignment usually
 * ends on the day somebody noticed, which is rarely the day it actually ended,
 * and the takings in between are attributed by that date. Folded and not
 * rendered until opened: a driver's page lists every past ride with one of
 * these, and nearly all of them are never touched.
 */
export function EndAssignmentForm({
  assignmentId,
  today,
  startsOn,
  endsOn = null,
}: {
  assignmentId: string;
  today: BusinessDay;
  startsOn: BusinessDay;
  endsOn?: BusinessDay | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const correcting = endsOn !== null;
  const label = correcting ? t("driver.correctAssignmentEnd") : t("driver.endAssignment");
  return (
    <LazyDisclosure
      summary={label}
      icon={correcting ? "edit" : "close"}
      tone="quiet"
      testId={correcting ? "correct-assignment-end" : "end-assignment"}
    >
      <RecordForm
        action={endAssignment}
        submitLabel={label}
        variant="secondary"
        resetOnSuccess={false}
      >
        {(errors, params) => (
          <div className="grid gap-3">
            <input type="hidden" name="id" value={assignmentId} />
            <LabelledField
              label={t("driver.endAssignmentOn")}
              error={fieldMessage(t, errors, "endsOn", params, locale)}
              render={(control) => (
                <DateField
                  {...control}
                  today={today}
                  min={startsOn}
                  name="endsOn"
                  defaultValue={endsOn ?? today}
                  required
                />
              )}
            />
            <ChangeReasonField error={errors.reason} />
          </div>
        )}
      </RecordForm>
    </LazyDisclosure>
  );
}
