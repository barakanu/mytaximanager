import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { isFleetManager } from "@mtm/domain";
import {
  calendarBounds,
  getDriver,
  isRecentlyReauthenticated,
  openAdvancesByDriver,
} from "@mtm/services";
import { loadRecord } from "@/lib/load-record";
import { firstParam, flagParam } from "@/lib/search-params";
import { motorcycleOptionsOn } from "@/lib/fleet-options";
import { editDriverHref } from "@/lib/routes";
import { driverName } from "@/lib/names";
import { DRIVER_STATUS_TONE, PERIOD_TONE } from "@/lib/status-tone";
import { formatDay } from "@/lib/day";
import { enumLabel } from "@mtm/platform/i18n";

import { Page, PageHeader } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { EntityLink } from "@/components/ui/entity-link";
import { resolvePeriod } from "@/lib/period";
import { EntityTasks } from "@/features/tasks/entity-tasks";
import { EntityLogbook } from "@/features/logbook/entity-logbook";
import { DriverPerformanceSection } from "@/features/reporting/entity-performance";
import { DriverAdvancesLink } from "@/features/drivers/driver-advances";
import { DriverStatementCard, statementSpan } from "@/features/drivers/driver-statement";
import { DriverFacts } from "@/features/drivers/driver-facts";
import { LicenceGlance } from "@/features/drivers/licence-glance";
import { PapersSummary } from "@/features/fleet/papers/papers-summary";
import { DriverMotorcycle } from "@/features/drivers/driver-motorcycle";
import { DriverRecords } from "@/features/drivers/driver-records";
import { SuspensionSection } from "@/features/drivers/suspension-section";
import { between } from "@/components/domain/row-parts";

/** Named by its kind, like every record's page (see the motorcycle's page). */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("driver");
  return { title: t("one") };
}

/**
 * One driver, on their own page.
 *
 * The facts, then the motorcycle they ride and the ones they rode, whether
 * they are suspended, what they still owe, and — for the manager — their documents, the export of their
 * personal data, the correction form and, once they have left, the erasure.
 * A partner reads who rides what; the telephone number, the notes and the
 * documents are the manager's alone, as they were on the roster.
 */
export default async function DriverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const isManager = isFleetManager(user.role);
  const { today, start } = await calendarBounds();
  const driver = await loadRecord(id, (driverId) => getDriver(driverId, today));
  const [advances, motorcycles, query] = await Promise.all([
    openAdvancesByDriver(),
    isManager ? motorcycleOptionsOn(today) : Promise.resolve([]),
    searchParams,
  ]);
  // Opened from its own "edit" button: the form is what was asked for.
  const editing = flagParam(query.edit);
  // Their days answer for the period in the URL: twelve weeks by default, the
  // performance screen's own default.
  const period = resolvePeriod(query, today, start, "quarter");
  const t = await getTranslations();
  const format = await getFormatter();

  const anonymised = driver.anonymizedAt !== null;
  // An anonymised record is closed: nothing on it is rewritten.
  const editable = isManager && !anonymised;
  const assignment = driver.currentAssignment;

  return (
    <Page width="medium">
      <PageHeader
        back={{
          href: "/drivers",
          screen: t("nav.drivers"),
          testId: "record-back",
        }}
        eyebrow={t("driver.one")}
        // A name is one word that cannot wrap; allowed to break rather than
        // run under the status beside it on a phone.
        title={
          <span className="[overflow-wrap:anywhere]">
            {driverName(anonymised ? "" : driver.name, t)}
          </span>
        }
        description={
          assignment ? (
            <>
              <EntityLink
                entity={{
                  kind: "motorcycle",
                  id: assignment.motorcycleId,
                  number: assignment.motorcycleNumber,
                }}
                tone="quiet"
              />
              {between(t("common.separator"))}
              {t("driver.assignedSince", { date: formatDay(format, assignment.since) })}
            </>
          ) : (
            t("driver.unassigned")
          )
        }
        actions={
          <>
            <Badge tone={DRIVER_STATUS_TONE[driver.status]}>
              {enumLabel(t, "driverStatus", driver.status)}
            </Badge>
            {driver.suspension ? (
              <Badge tone={PERIOD_TONE} testId="suspended">
                {t("suspension.badge")}
              </Badge>
            ) : null}
            {editable ? (
              <ButtonLink
                href={editDriverHref(driver.id)}
                icon="edit"
                aria-label={t("driver.editTitle", { name: driver.name })}
                data-testid="edit-link"
              >
                {/* Icon only on a phone: the name beside it needs the width more. */}
                <span className="hidden sm:inline">{t("common.edit")}</span>
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <LicenceGlance driverId={driver.id} canManage={editable} />
      <PapersSummary driverId={driver.id} today={today} />

      <DriverAdvancesLink
        driverId={driver.id}
        owed={advances.get(driver.id) ?? null}
        canLend={editable && driver.status !== "LEFT"}
        phone={isManager ? driver.phone : null}
      />

      {anonymised ? null : (
        <DriverStatementCard
          actor={user}
          driverId={driver.id}
          span={statementSpan(firstParam(query.releve))}
          today={today}
        />
      )}

      <DriverPerformanceSection driverId={driver.id} period={period} today={today} />

      <DriverMotorcycle
        driver={driver}
        motorcycles={motorcycles}
        today={today}
        editable={editable}
      />
      <SuspensionSection driver={driver} today={today} editable={editable} />

      <EntityTasks driverId={driver.id} canManage={editable} />
      <EntityLogbook driverId={driver.id} canManage={editable} />

      <DriverFacts driver={driver} canSeePrivate={isManager} />

      {isManager ? (
        <DriverRecords
          driver={driver}
          today={today}
          editing={editing}
          reauthConfirmed={isRecentlyReauthenticated(user.reauthenticatedAt)}
          owed={advances.get(driver.id) ?? null}
        />
      ) : null}
    </Page>
  );
}
