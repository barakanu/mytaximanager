import { useTranslations } from "next-intl";
import { PaymentStatus } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Badge } from "@/components/ui/badge";
import type { BadgeTone } from "@/lib/quality";

const TONES: Readonly<Record<PaymentStatus, BadgeTone>> = {
  DECLARED: "warning",
  CONFIRMED: "positive",
  REJECTED: "critical",
  VOIDED: "neutral",
};

/**
 * Where a payment stands, as a tag beside it: waiting, confirmed, not found,
 * cancelled. A declaration the fleet withdrew is still REJECTED in the books,
 * and is labelled as withdrawn so it is not read as a payment the operator
 * could not find.
 */
export function PaymentStatusBadge({
  status,
  withdrawn = false,
}: {
  status: PaymentStatus;
  /** True when a REJECTED row is a manager's own withdrawal. */
  withdrawn?: boolean;
}) {
  const t = useTranslations();
  if (withdrawn && status === PaymentStatus.REJECTED) {
    return (
      <Badge tone="neutral" data-status="withdrawn">
        {t("billing.withdrawnStatus")}
      </Badge>
    );
  }
  return (
    <Badge tone={TONES[status]} data-status={status}>
      {enumLabel(t, "paymentStatus", status)}
    </Badge>
  );
}

/** Whether a payment has a receipt to open. */
export function hasReceipt(status: PaymentStatus): boolean {
  return status === PaymentStatus.CONFIRMED || status === PaymentStatus.VOIDED;
}
