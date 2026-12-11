import { useTranslations } from "next-intl";
import { FleetStatus } from "@mtm/domain";
import { Badge } from "@/components/ui/badge";

/**
 * Where a fleet stands with the platform, in a tag: on trial or paying with
 * the days left, or closed and why. The operator scans a list of these.
 */
export function FleetStateBadge({
  status,
  mayWrite,
  daysLeft,
}: {
  status: FleetStatus;
  mayWrite: boolean;
  daysLeft: number | null;
}) {
  const t = useTranslations("admin");
  if (status === FleetStatus.SUSPENDED) {
    return (
      <Badge tone="critical" data-status="suspended">
        {t("stateSuspended")}
      </Badge>
    );
  }
  if (!mayWrite) {
    return (
      <Badge tone="critical" data-status="lapsed">
        {status === FleetStatus.TRIAL ? t("stateTrialOver") : t("stateLapsed")}
      </Badge>
    );
  }
  const soon = daysLeft !== null && daysLeft <= 7;
  if (status === FleetStatus.TRIAL) {
    return (
      <Badge tone={soon ? "warning" : "neutral"} data-status="trial">
        {t("stateTrial", { days: daysLeft ?? 0 })}
      </Badge>
    );
  }
  return (
    <Badge tone={soon ? "warning" : "positive"} data-status="paying">
      {daysLeft === null ? t("statePayingOpen") : t("statePaying", { days: daysLeft })}
    </Badge>
  );
}
