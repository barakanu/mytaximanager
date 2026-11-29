import { useFormatter, useTranslations } from "next-intl";
import { businessDayOrNull } from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { LabelledField } from "@/components/ui/field";
import { formatDay } from "@/lib/day";
import { fieldMessage } from "@/lib/messages";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * What a motorcycle had already paid back of its price before the books'
 * first day — asked only of one on the road by then, as its service date is
 * typed.
 *
 * A fleet opens its books owning motorcycles that have run for months, and
 * the books hold none of what those months brought in: left unsaid, a
 * motorcycle half paid off reads as owing its whole price, and its payback
 * as months away. Bought within the books, it has nothing to bring: the
 * field is not drawn, and the figures count nothing whatever is stored. No
 * `"use client"`: it follows the form that renders it.
 */
export function RecoveredBeforeBooksField({
  enteredServiceOn,
  defaultMinor = 0,
  errors,
}: {
  /** The service date as typed in the same form. */
  enteredServiceOn: string;
  defaultMinor?: number;
  errors: Record<string, string>;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const { activityStartsOn } = useFleetTerms();
  const onTheRoad = businessDayOrNull(enteredServiceOn);
  if (onTheRoad === null || activityStartsOn === null || onTheRoad >= activityStartsOn) {
    return null;
  }
  return (
    <LabelledField
      label={t("common.optional", { label: t("field.recoveredBeforeBooks") })}
      hint={t("motorcycle.recoveredBeforeBooksHelp", {
        day: formatDay(format, activityStartsOn, "dayLong"),
      })}
      error={fieldMessage(t, errors, "recoveredBeforeBooks")}
      render={(control) => (
        <AmountInput
          {...control}
          name="recoveredBeforeBooks"
          min={0}
          defaultMinor={defaultMinor}
          data-testid="recovered-before-books"
        />
      )}
    />
  );
}
