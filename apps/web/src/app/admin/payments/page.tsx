import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { platformPayments } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { buttonClass } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/ui/page";
import { PaymentRows } from "@/features/platform/payment-rows";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("paymentsTitle") };
}

/** Every payment across fleets, newest first: declared, confirmed, rejected, voided. */
export default async function AdminPaymentsPage() {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const payments = await platformPayments(operator.id);
  return (
    <Page>
      <PageHeader
        title={t("paymentsTitle")}
        description={t("paymentsLead")}
        actions={
          <a
            href="/admin/payments/export"
            download
            className={buttonClass({ variant: "secondary" })}
            data-testid="export-payments"
          >
            {t("exportPayments")}
          </a>
        }
      />
      <PaymentRows
        payments={payments}
        label={t("paymentsTitle")}
        empty={t("paymentsEmpty")}
        testId="payments"
      />
    </Page>
  );
}
