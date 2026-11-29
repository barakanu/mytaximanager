import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  fleetBillingView,
  listDrivers,
  openAdvancesByDriver,
} from "@mtm/services";

import { ButtonLink } from "@/components/ui/button";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { DriverRow } from "@/features/drivers/driver-row";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("drivers") };
}

/**
 * The roster, one row per driver.
 *
 * A row says who, which motorcycle and since when, and what they still owe
 * on advances — where the next advance is decided — and opens the page where
 * the rest lives. Working drivers first, suspended after them; those who
 * have left are history, kept and still correctable, folded away below.
 */
export default async function DriversPage() {
  // Partners read the roster — who rides what — and change nothing on it.
  const user = await requireUser();
  const t = await getTranslations();

  const today = await currentBusinessDay();
  const [drivers, advances, billing] = await Promise.all([
    // The rows need the current motorcycle, and a suspension running today,
    // and nothing of the history.
    listDrivers({ limit: MOST_ROWS }, today),
    openAdvancesByDriver(),
    fleetBillingView(user.fleetId),
  ]);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);

  // Working is with the fleet and not suspended today: a suspended driver can
  // still be put on a motorcycle, and is not counted as working.
  const working = drivers.filter(
    (driver) => !driver.anonymizedAt && driver.status === "ACTIVE" && !driver.suspension,
  ).length;
  const rank = (driver: (typeof drivers)[number]) => (driver.suspension ? 1 : 0);
  const current = drivers
    .filter((driver) => driver.status !== "LEFT")
    .sort((a, b) => rank(a) - rank(b));
  const departed = drivers.filter((driver) => driver.status === "LEFT");

  return (
    <Page width="medium">
      <PageHeader
        place="/drivers"
        title={t("nav.drivers")}
        description={t("driver.summary", { count: working })}
        actions={
          mayWrite && drivers.length > 0 ? (
            <ButtonLink
              href="/drivers/new"
              variant="primary"
              icon="plus"
              data-testid="add-driver-link"
            >
              {t("driver.addTitle")}
            </ButtonLink>
          ) : undefined
        }
      />

      {/* A partner cannot add a driver, so they are not told to. */}
      {drivers.length === 0 ? (
        <EmptyState
          title={t("driver.noneTitle")}
          description={mayWrite ? t("driver.noneHelp") : t("driver.nonePartnerHelp")}
          action={
            mayWrite ? (
              <ButtonLink
                href="/drivers/new"
                variant="primary"
                icon="plus"
                data-testid="add-driver-link"
              >
                {t("driver.noneCta")}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : null}

      {current.length > 0 ? (
        <RecordList label={t("driver.many")} testId="drivers-list">
          {current.map((driver) => (
            <DriverRow key={driver.id} driver={driver} owed={advances.get(driver.id) ?? null} />
          ))}
        </RecordList>
      ) : null}

      {departed.length > 0 ? (
        <LazyDisclosure
          testId="drivers-archive"
          tone="quiet"
          icon="archive"
          summary={t("driver.archive", { count: departed.length })}
        >
          <RecordList label={t("driver.archive", { count: departed.length })}>
            {departed.map((driver) => (
              <DriverRow
                key={driver.id}
                driver={driver}
                owed={advances.get(driver.id) ?? null}
                archived
              />
            ))}
          </RecordList>
        </LazyDisclosure>
      ) : null}
    </Page>
  );
}
