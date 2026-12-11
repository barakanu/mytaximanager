import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { LogEntryKind } from "@mtm/domain";
import { calendarBounds, selectableDrivers, selectableMotorcycles } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { FormPage } from "@/components/layout/form-page";
import { LogEntryForm } from "@/features/logbook/log-entry-form";
import { idParam, resolveDayParam } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("logbook");
  return { title: t("newTitle") };
}

/**
 * Writing a note.
 *
 * Opened from the logbook, from a motorcycle's or a driver's page, or from a
 * day: whatever the link named is filled in, and the caret is in the text.
 * A manager's page — a partner is sent to the logbook, as every form that
 * writes sends them to the screen it adds to.
 */
export default async function NewLogEntryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireManagerPage("/logbook");
  const t = await getTranslations();
  const params = await searchParams;
  const { today, start } = await calendarBounds();
  const [motorcycles, drivers] = await Promise.all([
    selectableMotorcycles(today),
    selectableDrivers(),
  ]);
  const day = resolveDayParam(params.day, today, start);

  return (
    <FormPage
      title={t("logbook.newTitle")}
      back={{
        href: "/logbook",
        screen: t("nav.logbook"),
      }}
    >
      <LogEntryForm
        today={today}
        values={{
          day,
          kind: LogEntryKind.GENERAL,
          text: "",
          // Only a subject the form can offer: a link naming a sold motorcycle
          // or a departed driver opens on the fleet rather than on a choice
          // the select does not hold.
          motorcycleId: idParam(params.motorcycle, motorcycles) ?? null,
          driverId: idParam(params.driver, drivers) ?? null,
        }}
        motorcycles={motorcycles}
        drivers={drivers}
      />
    </FormPage>
  );
}
