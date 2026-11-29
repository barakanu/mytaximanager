import { useFormatter, useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@mtm/domain";
import { type PlatformPayment, systemReasonOf } from "@mtm/services";
import { enumLabel } from "@mtm/platform/i18n";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { adminFleetHref } from "@/lib/routes";
import { PaymentStatusBadge } from "@/features/billing/payment-status";

/** Payments across fleets: who, how much, for how long, and where each stands. */
export function PaymentRows({
  payments,
  label,
  empty,
  testId,
}: {
  payments: readonly PlatformPayment[];
  label: string;
  empty: string;
  testId?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  if (payments.length === 0) return <p className="text-ink-muted text-sm">{empty}</p>;
  return (
    <RecordList label={label} testId={testId}>
      {payments.map((payment) => (
        <RecordRow
          key={payment.id}
          href={adminFleetHref(payment.fleetId)}
          testId={`payment-${payment.id}`}
          title={joinParts(t("common.separator"), [payment.fleetName, payment.fleetReference])}
          meta={joinParts(t("common.separator"), [
            enumLabel(t, "paymentMethod", payment.method),
            t("billing.monthsOption", { months: payment.months }),
            format.dateTime(payment.paidOn, "dayLong"),
            payment.payerReference,
          ])}
          amount={formatMoney(
            payment.amount,
            { code: payment.currencyCode, minorUnitExponent: 0 },
            locale,
          )}
          badge={
            <PaymentStatusBadge
              status={payment.status}
              withdrawn={systemReasonOf(payment.note) === "paymentWithdrawn"}
            />
          }
          stackBadge
        />
      ))}
    </RecordList>
  );
}
