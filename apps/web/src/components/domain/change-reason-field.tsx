import type { ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { Input, LabelledField } from "@/components/ui/field";

/**
 * The comment every correction asks for: a master-data update, a void, a
 * money correction.
 *
 * One component, because there were two — one named `reason`, one
 * `changeReason`, one uncontrolled, one controlled four times over inside the
 * correction shells — and a refusal from the server lands on whichever name
 * the action reads. The action decides the name; the field is the same.
 *
 * `error` is any truthy value: the sentence is always the same one, and a
 * caller that already knows the field is wrong should not have to translate
 * it. `autoFocus` puts the caret here when the form opens: the comment is the
 * first thing a correction asks for, so it is the first thing to type.
 */
export function ChangeReasonField({
  name = "reason",
  error,
  value,
  onChange,
  autoFocus = false,
  defaultValue,
  testId = "change-reason",
  className = "sm:col-span-2",
}: {
  /** The field name the server action reads. */
  name?: "reason" | "changeReason";
  /** Truthy when the last attempt was refused for want of a reason. */
  error?: string | boolean | null | undefined;
  /** Controlled, for a queued form that keeps its own state; uncontrolled otherwise. */
  value?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  autoFocus?: boolean;
  /** A reason offered in advance, for a change whose why is already known. */
  defaultValue?: string | undefined;
  testId?: string;
  className?: string;
}) {
  const t = useTranslations("history");

  return (
    <LabelledField
      className={className}
      label={t("changeReason")}
      hint={t("changeReasonHelp")}
      error={error ? t("changeReasonRequired") : undefined}
      render={(control) => (
        <Input
          {...control}
          name={name}
          required
          maxLength={200}
          autoComplete="off"
          autoFocus={autoFocus}
          data-testid={testId}
          {...(value === undefined ? {} : { value })}
          {...(value === undefined && defaultValue ? { defaultValue } : {})}
          {...(onChange ? { onChange } : {})}
        />
      )}
    />
  );
}
