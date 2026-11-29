import { getFormatter, getTranslations } from "next-intl/server";
import type { DriverAdvances, DriverSummary } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { RecordRow } from "@/components/ui/record-row";
import { Joined, Mark } from "@/components/domain/row-parts";
import { Money } from "@/components/domain/money";
import { driverHref } from "@/lib/routes";
import { DRIVER_STATUS_TONE, PERIOD_TONE } from "@/lib/status-tone";
import { formatDay } from "@/lib/day";
import { enumLabel } from "@mtm/platform/i18n";

/**
 * One driver on the roster: who, which motorcycle and since when, and what
 * they still owe on advances, opening the driver's own page. One who has left
 * says when instead of what they ride.
 */
export async function DriverRow({
  driver,
  owed,
  archived = false,
}: {
  driver: DriverSummary;
  owed: DriverAdvances | null;
  archived?: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const anonymised = driver.anonymizedAt !== null;
  const assignment = driver.currentAssignment;

  const meta = archived
    ? [driver.leftOn ? t("driver.leftOnDate", { date: formatDay(format, driver.leftOn) }) : null]
    : assignment
      ? [
          t("motorcycle.label", { number: assignment.motorcycleNumber }),
          // "Since", not "assigned since": beside an advance's amount the
          // longer words were cut to "Affecté depuis le…", the date lost.
          t("driver.since", { date: formatDay(format, assignment.since) }),
        ]
      : [t("driver.unassigned")];

  return (
    <RecordRow
      href={driverHref(driver.id)}
      leading={
        anonymised ? (
          <Mark>
            <Icon name="drivers" size="1.1rem" className="text-ink-faint" />
          </Mark>
        ) : (
          <Mark className="uppercase">{initialOf(driver.name)}</Mark>
        )
      }
      title={anonymised ? t("driver.anonymized") : driver.name}
      meta={<Joined parts={meta} />}
      badge={
        // Only a state that is not the ordinary one wears a pill: gone, or
        // suspended today — read from the suspension, never stored.
        driver.status !== "ACTIVE" ? (
          <Badge tone={DRIVER_STATUS_TONE[driver.status]}>
            {enumLabel(t, "driverStatus", driver.status)}
          </Badge>
        ) : driver.suspension ? (
          <Badge tone={PERIOD_TONE}>{t("suspension.badge")}</Badge>
        ) : undefined
      }
      amount={
        // What they have not brought back, where the next advance is decided:
        // the amount opposite the name, and what it is under it, as a column
        // of a book is headed. Said on the second line, it took the line the
        // motorcycle and the date were on — "Affecté depui…" — and a pill
        // beside the amount left a phone-width row no room for the name. An
        // inline box, which a departed driver's strike-through does not
        // cross: what they left owing is still owed.
        owed ? (
          <span className="text-warning inline-flex flex-col items-end gap-1">
            <Money amount={owed.outstanding} />
            <span
              className="inline-flex items-center gap-1 text-xs font-medium"
              data-testid="driver-open-advances"
            >
              <Icon name="debts" size="1em" />
              {t("driver.openAdvanceLabel", { count: owed.count })}
            </span>
          </span>
        ) : undefined
      }
      muted={archived}
      testId={`driver-${driver.id}`}
    />
  );
}

/** The first letter of a name, for the mark a row is found by. */
function initialOf(name: string): string {
  return [...name.trim()][0] ?? "";
}
