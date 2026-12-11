"use client";

import { useTranslations } from "next-intl";
import { PaymentMethod, type SubscriptionPlan } from "@mtm/domain";
import { declareSubscriptionPayment } from "@/app/actions/billing";
import { RecordForm } from "@/components/domain/record-form";
import { PaymentFields, type PaymentDefaults } from "@/features/billing/payment-fields";

/**
 * "We paid": how, how much, for how long, and the transaction's reference.
 * The amount starts at a month of the plan the fleet's size calls for, or at
 * the last confirmed renewal when one exists.
 */
export function DeclarePaymentForm({
  prices,
  plan,
  currencyCode,
  today,
  renewal,
}: {
  prices: readonly { months: number; amount: number }[];
  plan: SubscriptionPlan;
  currencyCode: string;
  today: string;
  renewal?: Pick<PaymentDefaults, "months" | "method" | "amount"> | null;
}) {
  const t = useTranslations("billing");
  const defaults = renewal
    ? {
        amount: renewal.amount,
        months: renewal.months,
        method: renewal.method,
        paidOn: today,
        today,
        plan,
      }
    : {
        amount: prices[0]?.amount ?? 0,
        months: prices[0]?.months ?? 1,
        method: PaymentMethod.MOBILE_MONEY,
        paidOn: today,
        today,
        plan,
      };
  return (
    <div id="declare" className="scroll-mt-20">
      <RecordForm
        action={declareSubscriptionPayment}
        submitLabel={t("declareSubmit")}
        submitIcon="check"
        successLabel={t("declared")}
        testId="declare-payment"
      >
        {(errors) => (
          <PaymentFields
            defaults={defaults}
            months={prices.map((price) => price.months)}
            currencyCode={currencyCode}
            errors={errors}
            withReference
          />
        )}
      </RecordForm>
    </div>
  );
}
