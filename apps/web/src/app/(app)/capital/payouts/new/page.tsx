import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { currentBusinessDay, listPartners } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { FormPage } from "@/components/layout/form-page";
import { PayoutForm } from "@/features/capital/payout-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("payout");
  return { title: t("newTitle") };
}

/** Recording money paid out to a partner: the manager's act, on its own page. */
export default async function NewPayoutPage() {
  const user = await requireManagerPage("/capital");
  const t = await getTranslations();
  const [partners, today] = await Promise.all([listPartners(user), currentBusinessDay()]);

  return (
    <FormPage
      title={t("payout.newTitle")}
      description={t("payout.help")}
      back={{ href: "/capital", screen: t("nav.capital") }}
    >
      <PayoutForm today={today} partners={partners} />
    </FormPage>
  );
}
