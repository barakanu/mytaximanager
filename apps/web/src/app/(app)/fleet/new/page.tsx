import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireManagerPage } from "@/lib/session";
import {
  currentBusinessDay,
  listPartners,
  nextMotorcycleNumber,
  operatingTerms,
} from "@mtm/services";
import { FormPage } from "@/components/layout/form-page";
import { driverOptionsOn } from "@/lib/fleet-options";
import { MotorcycleForm } from "@/features/fleet/motorcycle-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("motorcycle");
  return { title: t("newTitle") };
}

/**
 * Adding a motorcycle, on a page of its own.
 *
 * Adding one happens a handful of times a year, and the form used to sit
 * folded above the fleet, between the reader and it. Here it has its title,
 * its way back, and room for every field; saved, it opens the motorcycle's
 * own page, where the rider, the papers and the documents are recorded next.
 * Opened from getting started, the save returns there.
 */
export default async function NewMotorcyclePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  // Only the manager adds to the fleet; a partner is sent to the list.
  const user = await requireManagerPage("/fleet");
  const fromSetup = (await searchParams).from === "setup";
  const t = await getTranslations();
  const [terms, today, nextNumber] = await Promise.all([
    operatingTerms(),
    currentBusinessDay(),
    nextMotorcycleNumber(),
  ]);
  const [drivers, partners] = await Promise.all([driverOptionsOn(today), listPartners(user)]);

  return (
    <FormPage
      title={t("motorcycle.newTitle")}
      back={{
        href: fromSetup ? "/settings/setup" : "/fleet",
        screen: fromSetup ? t("settings.setupTitle") : t("nav.fleet"),
      }}
    >
      <MotorcycleForm
        today={today}
        nextNumber={nextNumber}
        defaultDailyTarget={terms.defaultDailyTarget}
        defaultMaintenanceShare={terms.defaultMaintenanceShare}
        drivers={drivers}
        partners={partners}
        fromSetup={fromSetup}
      />
    </FormPage>
  );
}
