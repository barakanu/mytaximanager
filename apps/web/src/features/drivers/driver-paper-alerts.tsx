import { getTranslations } from "next-intl/server";
import { type DriverPaperAlert } from "@mtm/services";
import { TextLink } from "@/components/ui/text-link";
import { driverPapersHref } from "@/lib/routes";
import {
  PaperAlertGroup,
  PaperAlertLinks,
  partitionPaperAlerts,
} from "@/features/fleet/papers/paper-alerts";

/** The one sentence a folded banner says, and whether it is critical. */
export async function driverAlertHeadline(
  alerts: readonly DriverPaperAlert[],
): Promise<{ text: string; critical: boolean }> {
  const t = await getTranslations("paper");
  const {
    critical: unlicensed,
    expired,
    expiring,
    lineCount,
  } = partitionPaperAlerts(alerts, "LICENCE");
  const headline =
    unlicensed.length > 0
      ? t("driverAlertTitle", { count: unlicensed.length })
      : expired.length > 0
        ? t("alertExpired", { count: expired.length })
        : t("alertExpiring", { count: expiring.length });
  return {
    text: lineCount > 1 ? t("alertSummary", { count: lineCount }) : headline,
    critical: unlicensed.length > 0 || expired.length > 0,
  };
}

/** The drivers an alert names, grouped by what is wrong with their papers. */
export async function DriverAlertPanels({ alerts }: { alerts: readonly DriverPaperAlert[] }) {
  const t = await getTranslations("paper");
  const {
    critical: unlicensed,
    expired,
    expiring,
    lineCount,
  } = partitionPaperAlerts(alerts, "LICENCE");
  const several = lineCount > 1;

  return (
    <div className="flex flex-col gap-3">
      {unlicensed.length > 0 ? (
        <PaperAlertGroup
          heading={several ? t("driverAlertTitle", { count: unlicensed.length }) : null}
        >
          <DriverLinks alerts={unlicensed} />
        </PaperAlertGroup>
      ) : null}
      {expired.length > 0 ? (
        <PaperAlertGroup heading={several ? t("alertExpired", { count: expired.length }) : null}>
          <DriverLinks alerts={expired} />
        </PaperAlertGroup>
      ) : null}
      {expiring.length > 0 ? (
        <PaperAlertGroup heading={several ? t("alertExpiring", { count: expiring.length }) : null}>
          <DriverLinks alerts={expiring} />
        </PaperAlertGroup>
      ) : null}
    </div>
  );
}

function DriverLinks({ alerts }: { alerts: readonly DriverPaperAlert[] }) {
  const unique = [...new Map(alerts.map((alert) => [alert.driverId, alert])).values()];
  return (
    <PaperAlertLinks
      links={unique.map((alert) => (
        <TextLink
          key={alert.driverId}
          href={driverPapersHref(alert.driverId)}
          data-testid="driver-paper-alert-link"
        >
          {alert.name}
        </TextLink>
      ))}
    />
  );
}
