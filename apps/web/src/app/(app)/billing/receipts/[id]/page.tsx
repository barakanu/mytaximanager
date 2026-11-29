import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { type PaymentReceipt, paymentReceipt } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { invoiceIssuer } from "@/lib/operator-legal";
import { Page, PageHeader } from "@/components/ui/page";
import { Receipt } from "@/features/billing/receipt";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const t = await getTranslations("billing");
  try {
    const user = await requireUser();
    const receipt = await paymentReceipt(user, (await params).id);
    if (receipt.status === "VOIDED" && receipt.creditNoteNumber) {
      return { title: t("creditNoteTitle") };
    }
  } catch {
    // Title falls back below when the receipt is missing or the reader may not open it.
  }
  return { title: t("receiptTitle") };
}

/** A payment's invoice (or credit note), for anyone in the fleet that paid it. */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  let receipt: PaymentReceipt;
  try {
    receipt = await paymentReceipt(user, id);
  } catch {
    notFound();
  }
  const t = await getTranslations("billing");
  const title =
    receipt.status === "VOIDED" && receipt.creditNoteNumber
      ? t("creditNoteTitle")
      : t("receiptTitle");
  return (
    <Page width="narrow">
      <PageHeader back={{ href: "/billing", screen: t("title") }} title={title} />
      <Receipt receipt={receipt} issuer={await invoiceIssuer()} />
    </Page>
  );
}
