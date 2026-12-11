import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  debtHistory,
  fleetBillingView,
  outstandingDebtsByType,
} from "@mtm/services";
import { ButtonLink } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { EmptyState, Notice, Page, PageHeader } from "@/components/ui/page";
import { DebtHistorySections } from "@/features/debts/history-list";
import { DebtTiles } from "@/features/debts/debt-tiles";
import { NOTHING_OWED, advancesOf } from "@/features/debts/advances-of";
import { OutstandingSection } from "@/features/debts/outstanding-section";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { ExportMenu } from "@/features/reporting/export-links";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { optionalDriver } from "@/lib/optional-driver";
import { requireUser } from "@/lib/session";
import { flagParam, idParam } from "@/lib/search-params";
import { driverName } from "@/lib/names";
import { hrefWith } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("debts");
  return { title: t("title") };
}

/** Settled and cancelled debts shown before the reader asks for the rest. */
const HISTORY_SHOWN = 20;

/**
 * What is owed, both ways: one row per debt, opening the debt's own page,
 * where it is repaid, corrected or cancelled.
 *
 * Late first, then the largest balances. The list is opened to find out what
 * has to be paid; what is settled or cancelled waits below, folded away.
 *
 * Opened from a driver's page (`?driver=`), it is that driver's advances
 * alone, under a chip that lifts the filter; the history, which is the
 * fleet's, waits for the chip to be lifted.
 */
export default async function DebtsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const t = await getTranslations();
  const day = await currentBusinessDay();
  const query = await searchParams;
  const wholeHistory = flagParam(query.history, "all");
  const driverId = idParam(query.driver);

  // What the fleet owes and what its drivers owe it are two lists and two
  // totals, each ranked late first: the service's, shared with the dashboard.
  const [owed, history, driver, billing] = await Promise.all([
    outstandingDebtsByType(day),
    debtHistory(wholeHistory ? MOST_ROWS : HISTORY_SHOWN),
    driverId ? optionalDriver(driverId, day) : Promise.resolve(null),
    fleetBillingView(user.fleetId),
  ]);
  const suppliers = driver ? NOTHING_OWED : owed.suppliers;
  const advances = driver ? advancesOf(owed.advances, driver.id) : owed.advances;
  const shortfalls = driver ? advancesOf(owed.arrears, driver.id) : owed.arrears;

  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const openCount = suppliers.debts.length + advances.debts.length + shortfalls.debts.length;
  const nothingEver =
    openCount === 0 &&
    history.settledCount === 0 &&
    history.voidedCount === 0 &&
    history.writtenOffCount === 0;

  const newDebt = mayWrite ? (
    <ButtonLink
      href={hrefWith("/debts/new", { driver: driver?.id })}
      variant="primary"
      icon="plus"
      data-testid="new-debt"
    >
      {t("debt.newTitle")}
    </ButtonLink>
  ) : null;

  return (
    <Page width="medium">
      <PageHeader
        place="/debts"
        title={t("debts.title")}
        description={t("debts.pageHelp")}
        actions={
          <>
            {newDebt}
            <ExportMenu datasets={["debts", "repayments"]} />
          </>
        }
      />

      {driver ? (
        <div>
          <FilterChip
            href="/debts"
            label={t("common.driverFilter", { name: driverName(driver.name, t) })}
            removeLabel={t("common.removeFilter", {
              filter: t("common.driverFilter", { name: driverName(driver.name, t) }),
            })}
            testId="debts-driver-filter"
          />
        </div>
      ) : null}

      {mayWrite ? (
        <OnThisDevice ownerId={user.id} kinds={["debt", "repayment", "revenue_with_retention"]} />
      ) : null}

      <DebtTiles suppliers={suppliers} advances={advances} shortfalls={shortfalls} />

      {nothingEver ? (
        // No action here: the header's is the page's one stamp, and the same
        // button drawn twice was two elements under one test id.
        <EmptyState title={t("debt.noneOutstanding")} description={t("debt.noneHelp")} />
      ) : openCount === 0 ? (
        <Notice tone="positive">{t("debt.noneOutstanding")}</Notice>
      ) : null}

      <OutstandingSection
        list={suppliers}
        title={t("debts.owed")}
        day={day}
        testId="supplier-debts"
      />
      <OutstandingSection
        list={advances}
        title={t("debts.receivable")}
        day={day}
        testId="driver-advances"
      />
      <OutstandingSection
        list={shortfalls}
        title={t("debts.shortfalls")}
        day={day}
        testId="driver-arrears"
      />

      {driver ? null : <DebtHistorySections history={history} day={day} />}
    </Page>
  );
}
