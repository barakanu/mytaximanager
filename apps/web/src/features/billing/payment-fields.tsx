"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  PaymentMethod,
  SubscriptionPlan,
  isMemberOf,
  membersOf,
  priceFor,
  toBusinessDay,
} from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { EnumSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField, Select } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/** What a payment form starts from. */
export interface PaymentDefaults {
  readonly amount: number;
  readonly months: number;
  readonly method: PaymentMethod;
  readonly paidOn: string;
  /** The platform's today: no payment is dated after it. */
  readonly today: string;
  /** The plan the amount is priced from. */
  readonly plan: SubscriptionPlan;
  readonly payerReference?: string | null;
}

/**
 * A payment's fields, once for the manager who declares it and the operator
 * who records or confirms it: the method, the length, the amount in francs,
 * the day, and — as the form needs them — the transaction's reference, the
 * plan and a note.
 *
 * The amount follows the length and the plan as they are chosen — the price
 * of what is being paid for — and stays the person's to correct: what
 * arrived is what is recorded.
 */
export function PaymentFields({
  defaults,
  months: lengths,
  currencyCode,
  errors,
  withReference,
  withPlan = false,
  withNote = false,
}: {
  defaults: PaymentDefaults;
  /** The lengths offered, in months. */
  months: readonly number[];
  currencyCode: string;
  errors: Record<string, string>;
  withReference: boolean;
  withPlan?: boolean;
  withNote?: boolean;
}) {
  const t = useTranslations();
  const [months, setMonths] = useState(defaults.months);
  const [plan, setPlan] = useState(defaults.plan);
  // The figure the form was opened with until a length or a plan is chosen.
  const [chosen, setChosen] = useState(false);
  const amount = chosen ? priceFor(plan, months) : defaults.amount;
  return (
    <FormGrid>
      <LabelledField
        label={t("billing.method")}
        render={(control) => (
          <EnumSelect
            {...control}
            namespace="paymentMethod"
            values={membersOf(PaymentMethod)}
            name="method"
            defaultValue={defaults.method}
            data-testid="payment-method"
          />
        )}
      />
      <LabelledField
        label={t("billing.months")}
        error={fieldMessage(t, errors, "months")}
        render={(control) => (
          <Select
            {...control}
            name="months"
            value={String(months)}
            onChange={(event) => {
              setMonths(Number(event.target.value));
              setChosen(true);
            }}
            data-testid="payment-months"
          >
            {[...new Set([...lengths, defaults.months])]
              .sort((a, b) => a - b)
              .map((count) => (
                <option key={count} value={count}>
                  {t("billing.monthsOption", { months: count })}
                </option>
              ))}
          </Select>
        )}
      />
      <LabelledField
        label={t("billing.amountPaid")}
        error={fieldMessage(t, errors, "amount")}
        render={(control) => (
          <AmountInput
            {...control}
            // Remounted with the price of each new choice: the field is the
            // person's own between two choices.
            key={amount}
            name="amount"
            required
            defaultMinor={amount}
            currency={{ code: currencyCode, minorUnitExponent: 0 }}
            data-testid="payment-amount"
          />
        )}
      />
      <LabelledField
        label={t("billing.paidOn")}
        error={fieldMessage(t, errors, "paidOn")}
        render={(control) => (
          <DateField
            {...control}
            name="paidOn"
            required
            today={toBusinessDay(defaults.today)}
            beforeActivity
            defaultValue={defaults.paidOn}
          />
        )}
      />
      {withPlan ? (
        <LabelledField
          label={t("billing.plan")}
          render={(control) => (
            <EnumSelect
              {...control}
              namespace="subscriptionPlan"
              values={membersOf(SubscriptionPlan)}
              name="plan"
              value={plan}
              onChange={(event) => {
                if (isMemberOf(SubscriptionPlan, event.target.value)) setPlan(event.target.value);
                setChosen(true);
              }}
            />
          )}
        />
      ) : null}
      {withReference ? (
        <LabelledField
          label={t("billing.payerReference")}
          hint={t("billing.payerReferenceHint")}
          className={withPlan ? "" : "sm:col-span-2"}
          error={fieldMessage(t, errors, "payerReference")}
          render={(control) => (
            <Input
              {...control}
              name="payerReference"
              maxLength={120}
              autoComplete="off"
              defaultValue={defaults.payerReference ?? ""}
              data-testid="payment-reference"
            />
          )}
        />
      ) : null}
      {withNote ? (
        <LabelledField
          label={t("common.optional", { label: t("admin.note") })}
          className="sm:col-span-2"
          error={fieldMessage(t, errors, "note")}
          render={(control) => <Input {...control} name="note" maxLength={500} />}
        />
      ) : null}
    </FormGrid>
  );
}
