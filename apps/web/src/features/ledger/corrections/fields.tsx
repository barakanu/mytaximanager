import type { ComponentProps, ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AmountInput } from "@/components/domain/amount-input";
import { DateField } from "@/components/ui/date-field";
import { LabelledField } from "@/components/ui/field";

/**
 * The two fields every correction asks for: the day the record is about and
 * what it moved.
 *
 * Seven copies of this pair — a labelled date that stops at the fleet's today,
 * a labelled amount the end-to-end suite finds as `correct-amount` — sat in
 * the corrections module, controlled in the queued forms and named in the desk
 * forms. The input's own props say which: `value` and `onChange` for a form
 * that keeps its state, `name` and a default for one the browser posts.
 */

type DateInputProps = Pick<
  ComponentProps<typeof DateField>,
  "today" | "min" | "name" | "value" | "defaultValue" | "onChange"
>;

export function CorrectionDateField({
  label,
  error,
  ...input
}: DateInputProps & {
  /** The date's name on this record, when it is not simply "date". */
  label?: ReactNode;
  error?: string | undefined;
}) {
  const t = useTranslations("field");
  return (
    <LabelledField
      label={label ?? t("date")}
      error={error}
      render={(control) => <DateField {...control} {...input} required />}
    />
  );
}

type AmountInputProps = Pick<
  ComponentProps<typeof AmountInput>,
  "name" | "value" | "defaultMinor" | "onChange" | "required"
>;

export function CorrectionAmountField({
  label,
  hint,
  error,
  ...input
}: AmountInputProps & {
  /** What the amount is on this record, when it is not simply "amount". */
  label?: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
}) {
  const t = useTranslations("field");
  return (
    <LabelledField
      label={label ?? t("amount")}
      hint={hint}
      error={error}
      render={(control) => <AmountInput {...control} {...input} data-testid="correct-amount" />}
    />
  );
}
