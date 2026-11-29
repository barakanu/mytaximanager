import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { type PlatformPayment, platformReceipt } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { invoiceIssuer } from "@/lib/operator-legal";
import { Page, PageHeader } from "@/components/ui/page";
import { adminFleetHref } from "@/lib/routes";
import { Receipt } from "@/features/billing/receipt";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ fleetId: string; paymentId: string }>;
}): Promise<Metadata> {
  const t = await getTranslations("billing");
  try {
    const operator = await requirePlatformOperator();
    const { fleetId, paymentId } = await params;
    const payment = await platformReceipt(operator.id, fleetId, paymentId);
    if (payment.status === "VOIDED" && payment.creditNoteNumber) {
      return { title: t("creditNoteTitle") };
    }
  } catch {
    // Title falls back below when the receipt is missing.
  }
  return { title: t("receiptTitle") };
}

/** A fleet's invoice (or credit note), opened from the console. */
export default async function AdminReceiptPage({
  params,
}: {
  params: Promise<{ fleetId: string; paymentId: string }>;
}) {
  const operator = await requirePlatformOperator();
  const { fleetId, paymentId } = await params;
  let payment: PlatformPayment;
  try {
    payment = await platformReceipt(operator.id, fleetId, paymentId);
  } catch {
    notFound();
  }
  const t = await getTranslations();
  const title =
    payment.status === "VOIDED" && payment.creditNoteNumber
      ? t("billing.creditNoteTitle")
      : t("billing.receiptTitle");
  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: adminFleetHref(fleetId), screen: payment.fleetName }}
        title={title}
      />
      <Receipt
        receipt={{ ...payment, fleetReference: payment.fleetReference }}
        issuer={await invoiceIssuer()}
      />
    </Page>
  );
}
