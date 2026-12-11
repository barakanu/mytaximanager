import type { Metadata } from "next";
import { Suspense } from "react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import type { BusinessDay } from "@mtm/domain";
import { addDays, isFleetManager } from "@mtm/domain";
import { resolveDayParam } from "@/lib/search-params";
import {
  accountBalances,
  calendarBounds,
  cashCountsOn,
  catchUpDays,
  currentClosing,
  fleetBillingView,
  driverPaperAlerts,
  fleetPaperAlerts,
  openAdvancesByDriver,
  outstandingDebtsByType,
  payableStandDowns,
  selectableMotorcycles,
  todayOverview,
  weekInForce,
  type DriverAdvances,
} from "@mtm/services";
import { Page, PageHeader } from "@/components/ui/page";
import { PanelSkeleton } from "@/components/ui/skeleton";
import { DayCopyButton } from "@/features/today/day-copy-button";
import { loadDay } from "@/features/today/load-day";
import { DayLogbook } from "@/features/logbook/day-logbook";
import { TasksDue } from "@/features/tasks/tasks-due";
import { PaperDayAlerts } from "@/features/fleet/papers/paper-day-alerts";
import { DayEntry } from "@/features/today/day-entry";
import { DayRead } from "@/features/today/day-read";
import { dayReadRow } from "@/features/today/day-row";
import { DayNavigator } from "@/features/today/day-navigator";
import { DayNotices } from "@/features/today/day-notices";
import { KeepCatchUpDays } from "@/features/today/keep-catch-up-days";
import { DaysToRecord } from "@/components/domain/days-to-record";
import { DayAccounts } from "@/features/today/day-accounts";
import { QuickExpense } from "@/features/today/quick-expense";
import { WeekStrip } from "@/features/today/week-strip";
import { SetupCard } from "@/features/today/setup-card";
import { OpenDebts } from "@/features/today/open-debts";
import { capitalised, formatDay, sameYear } from "@/lib/day";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("today");
  return { title: t("title") };
}

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  // Role and subscription: a manager on a lapsed fleet reads the day, does not write it.
  const canWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);

  const [{ today, start }, closing] = await Promise.all([calendarBounds(), currentClosing()]);
  const day = resolveDayParam((await searchParams).day, today, start);

  const t = await getTranslations("today");
  const common = await getTranslations("common");
  const format = await getFormatter();
  const locale = await getLocale();
  // Today and yesterday have a name of their own; any other day is named by
  // its weekday.
  const named = day === today || day === addDays(today, -1);

  return (
    <Page width="medium">
      <PageHeader
        // The screen is named for the day it shows: "Aujourd'hui" over the
        // takings of a Wednesday three weeks back said the wrong day in the
        // largest letters on the page. Today, yesterday, then the weekday.
        title={
          day === today
            ? t("title")
            : day === addDays(today, -1)
              ? common("yesterday")
              : capitalised(formatDay(format, day, "weekdayLong"), locale)
        }
        description={t("subtitle", {
          // The weekday is in the title when the title is one. The year is
          // noise on a date of the year under way and essential on another.
          date: formatDay(
            format,
            day,
            named
              ? sameYear(day, today)
                ? "dayFullNoYear"
                : "dayFull"
              : sameYear(day, today)
                ? "dayLongNoYear"
                : "dayLong",
          ),
        })}
        // The day as text, for the partners' conversation: what the manager
        // used to type out by hand every evening.
        actions={
          <>
            <DayNavigator day={day} today={today} />
            <DayCopyButton day={day} />
          </>
        }
      />

      <DayNotices
        day={day}
        today={today}
        closedThrough={closing?.closedThrough ?? null}
        canWrite={canWrite}
      />

      {/* A fleet that is still being set up is shown the way to its first
          evening of takings, above the day it will record. */}
      {canWrite && day === today ? (
        <Suspense fallback={null}>
          <SetupCard fleetId={user.fleetId} userId={user.id} />
        </Suspense>
      ) : null}

      <Suspense fallback={<PanelSkeleton rows={6} />}>
        <TodayBody day={day} today={today} start={start} ownerId={user.id} canWrite={canWrite} />
      </Suspense>
    </Page>
  );
}

async function TodayBody({
  day,
  today,
  start,
  ownerId,
  canWrite,
}: {
  day: BusinessDay;
  today: BusinessDay;
  start: BusinessDay;
  ownerId: string;
  canWrite: boolean;
}) {
  // The motorcycles an expense may name and the advances a card collects are
  // for the entry screen only: a reader's page does not ask for them.
  const [
    rows,
    overview,
    missing,
    motorcycles,
    advances,
    balances,
    counts,
    weekInForceOnDay,
    alerts,
    riderAlerts,
    payable,
    owed,
  ] = await Promise.all([
    loadDay(day),
    todayOverview(day, today),
    // How far back the catch-up list looks is a setting, three weeks unless a
    // manager says otherwise.
    catchUpDays(today),
    canWrite ? selectableMotorcycles(today) : [],
    // Collected from the card the driver is standing in front of, when the
    // day's takings are handed over: each advance, oldest first.
    canWrite ? openAdvancesByDriver() : new Map<string, DriverAdvances>(),
    // What each account holds at the end of the day on screen: what a count
    // is made against, and what a cost that would take one below zero is
    // warned about before it is saved.
    accountBalances(day),
    cashCountsOn(day),
    // What each weekday is, for the page kept on the device and reopened on
    // a later day with no network: it reads again what that day owes.
    weekInForce(day),
    // Which motorcycles ride on insurance that has run out: their card offers
    // to take them off the road for their papers. Which riders are on duty
    // without a paper that still covers them: the card names them too.
    canWrite ? fleetPaperAlerts(today) : [],
    canWrite ? driverPaperAlerts(today) : [],
    // What a repair paid at the garage may say it paid for.
    canWrite ? payableStandDowns(today) : [],
    outstandingDebtsByType(today),
  ]);
  const uninsured = new Set(
    alerts
      .filter((alert) => alert.kind === "INSURANCE" && alert.status !== "EXPIRING")
      .map((alert) => alert.motorcycleId),
  );
  const uncoveredRiders = new Set(
    riderAlerts.filter((alert) => alert.status !== "EXPIRING").map((alert) => alert.driverId),
  );
  const { days } = overview;

  return (
    <>
      {/* The week first: which day is missing is the question a manager back
          from a day away opens the screen with, and the strip answers it
          above the first card. */}
      <WeekStrip days={days} current={day} today={today} start={start} />

      {canWrite ? (
        <DayEntry
          day={day}
          today={today}
          renderedAsToday={day === today}
          ownerId={ownerId}
          hasFleet={motorcycles.length > 0}
          week={weekInForceOnDay.kinds}
          rows={rows.map((row) => ({
            ...dayReadRow(row),
            advances: row.driver ? (advances.get(row.driver.id)?.advances ?? []) : [],
            uninsured: uninsured.has(row.motorcycle.id),
            uncoveredRider: row.driver ? uncoveredRiders.has(row.driver.id) : false,
          }))}
          // One line for papers that cannot wait, under the day's total. The
          // card says which motorcycle rides without insurance, and which
          // rider is on duty without a paper that still covers them; the
          // answer stays folded in here.
          alerts={<PaperDayAlerts today={today} canWrite />}
        />
      ) : (
        <>
          <PaperDayAlerts today={today} />
          <DayRead rows={rows.map(dayReadRow)} />
        </>
      )}

      {/* The money the day leaves: a cost paid on the spot, and what each
          account holds that evening with the count made against it. */}
      <DayAccounts day={day} balances={balances} counts={counts} canWrite={canWrite}>
        {canWrite ? (
          <QuickExpense
            day={day}
            today={today}
            renderedAsToday={day === today}
            ownerId={ownerId}
            motorcycles={motorcycles}
            balances={balances}
            payable={payable}
          />
        ) : null}
      </DayAccounts>

      <OpenDebts owed={owed} day={today} canWrite={canWrite} />

      {/* What is due today and what happened today, beside the takings they
          belong with: the to-do list first, the logbook after it. */}
      <TasksDue today={today} canManage={canWrite} />
      <DayLogbook day={day} canManage={canWrite} />

      {/* Days older than the strip above: the week page carries this week's
          figures, and a day two weeks back is not on that strip. */}
      <DaysToRecord days={missing} current={day} />
      {canWrite ? <KeepCatchUpDays days={missing.map((coverage) => coverage.day)} /> : null}
    </>
  );
}
