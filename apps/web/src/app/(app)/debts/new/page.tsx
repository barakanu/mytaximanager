import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { currentBusinessDay, selectableDrivers } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { idParam } from "@/lib/search-params";
import { FormPage } from "@/components/layout/form-page";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { DebtForm } from "@/features/debts/debt-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("debt");
  return { title: t("newTitle") };
}

/**
 * Opening a debt — a supplier balance or an advance to a driver — on a page
 * of its own. The form goes through the on-device queue, so what is typed
 * here in the yard with no signal still lands exactly once. What is still on
 * the device is listed above the form — the debts, and the repayments
 * collected against them — so a debt that has not arrived yet is not opened
 * a second time.
 *
 * `?driver=` opens it as an advance to that driver: the driver's page offers
 * "Nouvelle avance" here.
 */
export default async function NewDebtPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireManagerPage("/debts");
  const t = await getTranslations();
  const [today, drivers, query] = await Promise.all([
    currentBusinessDay(),
    selectableDrivers(),
    searchParams,
  ]);
  const fromSetup = query.from === "setup";

  return (
    <FormPage
      title={t("debt.newTitle")}
      description={t("debts.pageHelp")}
      back={{
        href: fromSetup ? "/settings/setup" : "/debts",
        screen: fromSetup ? t("settings.setupTitle") : t("nav.debts"),
      }}
      aside={
        <OnThisDevice ownerId={user.id} kinds={["debt", "repayment", "revenue_with_retention"]} />
      }
    >
      <DebtForm today={today} drivers={drivers} driverId={idParam(query.driver, drivers)} />
    </FormPage>
  );
}
