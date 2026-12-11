import { useFormatter, useTranslations } from "next-intl";
import type { PlatformFleet } from "@mtm/services";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { adminFleetHref } from "@/lib/routes";
import { FleetStateBadge } from "@/features/platform/fleet-state";

/** Fleets as the console lists them: name and reference, size, who runs it, where it stands. */
export function FleetRows({
  fleets,
  label,
  empty,
  testId,
}: {
  fleets: readonly PlatformFleet[];
  label: string;
  empty: string;
  testId?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  if (fleets.length === 0) return <p className="text-ink-muted text-sm">{empty}</p>;
  return (
    <RecordList label={label} testId={testId}>
      {fleets.map((fleet) => (
        <RecordRow
          key={fleet.id}
          href={adminFleetHref(fleet.id)}
          testId={`fleet-${fleet.reference}`}
          title={joinParts(t("common.separator"), [fleet.name, fleet.reference])}
          meta={joinParts(t("common.separator"), [
            t("admin.motorcycles", { count: fleet.motorcyclesInService }),
            fleet.managers[0]?.name ?? null,
            fleet.lastEntryAt
              ? t("admin.lastEntry", { date: format.dateTime(fleet.lastEntryAt, "instantLong") })
              : t("admin.noEntryYet"),
          ])}
          badge={
            <FleetStateBadge
              status={fleet.status}
              mayWrite={fleet.mayWrite}
              daysLeft={fleet.daysLeft}
            />
          }
          stackBadge
        />
      ))}
    </RecordList>
  );
}
