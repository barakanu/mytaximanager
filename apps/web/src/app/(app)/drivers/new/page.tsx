import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireManagerPage } from "@/lib/session";
import { currentBusinessDay } from "@mtm/services";
import { FormPage } from "@/components/layout/form-page";
import { motorcycleOptionsOn } from "@/lib/fleet-options";
import { DriverForm } from "@/features/drivers/driver-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("driver");
  return { title: t("newTitle") };
}

/**
 * Adding a driver, on a page of its own, with the motorcycle they take.
 *
 * Saved, it opens the driver's own page, where their documents and their
 * motorcycle are recorded next. Opened from getting started, the save returns
 * there.
 */
export default async function NewDriverPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  // Only the manager adds to the roster; a partner is sent to the list.
  await requireManagerPage("/drivers");
  const fromSetup = (await searchParams).from === "setup";
  const t = await getTranslations();
  const today = await currentBusinessDay();
  const motorcycles = await motorcycleOptionsOn(today);

  return (
    <FormPage
      title={t("driver.newTitle")}
      back={{
        href: fromSetup ? "/settings/setup" : "/drivers",
        screen: fromSetup ? t("settings.setupTitle") : t("nav.drivers"),
      }}
    >
      <DriverForm today={today} motorcycles={motorcycles} fromSetup={fromSetup} />
    </FormPage>
  );
}
