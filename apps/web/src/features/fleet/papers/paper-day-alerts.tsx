import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { driverPaperAlerts, fleetPaperAlerts } from "@mtm/services";
import { CollapsibleAlert } from "@/components/ui/collapsible-alert";
import { DriverAlertPanels, driverAlertHeadline } from "@/features/drivers/driver-paper-alerts";
import {
  MotorcycleAlertPanels,
  motorcycleAlertHeadline,
} from "@/features/fleet/papers/paper-alerts";
import { between } from "@/components/domain/row-parts";

/**
 * Papers that cannot wait, as one line.
 *
 * A motorcycle and a driver used to be two banners. One sentence names both;
 * the names and the one-tap answer stay folded inside it. A screen that has
 * only one of the two keeps that banner's own test id. Overview screens pass
 * `defaultOpen` when the alert is the answer the page is opened for.
 */
export async function PaperDayAlerts({
  today,
  canWrite = false,
  defaultOpen = false,
}: {
  today: BusinessDay;
  canWrite?: boolean;
  defaultOpen?: boolean;
}) {
  const [motorcycles, drivers] = await Promise.all([
    fleetPaperAlerts(today),
    driverPaperAlerts(today),
  ]);
  if (motorcycles.length === 0 && drivers.length === 0) return null;

  const [t, motorcycle, driver] = await Promise.all([
    getTranslations(),
    motorcycles.length > 0 ? motorcycleAlertHeadline(motorcycles) : null,
    drivers.length > 0 ? driverAlertHeadline(drivers) : null,
  ]);
  const summary =
    motorcycle && driver
      ? `${motorcycle.text}${between(t("common.separator"))}${driver.text}`
      : (motorcycle?.text ?? driver?.text ?? "");
  const critical = Boolean(motorcycle?.critical || driver?.critical);

  return (
    <CollapsibleAlert
      tone={critical ? "critical" : "warning"}
      summary={summary}
      defaultOpen={defaultOpen}
      testId={motorcycles.length > 0 ? "paper-alerts" : "driver-paper-alerts"}
    >
      <div className="flex flex-col gap-3">
        {motorcycles.length > 0 ? (
          <MotorcycleAlertPanels alerts={motorcycles} today={today} canWrite={canWrite} />
        ) : null}
        {drivers.length > 0 ? <DriverAlertPanels alerts={drivers} /> : null}
      </div>
    </CollapsibleAlert>
  );
}
