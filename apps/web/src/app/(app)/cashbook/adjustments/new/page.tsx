import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { currentBusinessDay } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { AdjustmentForm } from "@/features/ledger/forms/adjustment-form";
import { FormPage } from "@/components/layout/form-page";
import { Notice } from "@/components/ui/page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("cashbook");
  return { title: t("newAdjustment") };
}

/**
 * Reconciling a discrepancy, on a page of its own.
 *
 * The rarest write in the application, and the one with no operation behind
 * it, so the warning that says what it is for stands above the form rather
 * than folded with it. Bound to a server action: an adjustment is made at the
 * desk with the box open, not in the field, and needs the network when it is
 * recorded.
 *
 * The manager's alone: a partner who opens the address is shown the cash book
 * instead.
 */
export default async function NewAdjustmentPage() {
  await requireManagerPage("/cashbook");
  const [t, today] = await Promise.all([getTranslations(), currentBusinessDay()]);

  return (
    <FormPage
      title={t("cashbook.newAdjustment")}
      description={t("correction.adjustment")}
      back={{ href: "/cashbook", screen: t("nav.cashbook") }}
      aside={<Notice tone="warning">{t("correction.adjustmentHelp")}</Notice>}
    >
      <AdjustmentForm today={today} />
    </FormPage>
  );
}
