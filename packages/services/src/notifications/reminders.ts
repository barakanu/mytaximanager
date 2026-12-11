import { DayKind, isOverdue, type BusinessDay } from "@mtm/domain";
import { createTranslator } from "@mtm/platform/i18n";
import { debtDue, listOutstandingDebts } from "../documents/debt-balances";
import { fleetPaperAlerts } from "../fleet/papers";
import { driverPaperAlerts } from "../fleet/driver-papers";
import { openRenewalTasks } from "../fleet/renewals";
import { taskCounts } from "../fleet/tasks-due";
import { kindOfDay } from "../fleet/working-weeks";
import { motorcyclesMissingRevenue } from "../reporting/performance";
import { currentBusinessDay } from "../shared/terms";
import { notifyManagers, settle, spokenDay } from "./delivery";
import type { JobOutcome } from "./job-outcome";

/**
 * The managers' nudges: an evening one for what was not recorded, an evening
 * one for what is overdue, a morning one for what needs doing.
 *
 * Each reproduces a habit the team already had without depending on anyone
 * remembering it, and each is silent when there is nothing to say: a reminder
 * that arrives every day regardless stops being read within a week. How they
 * are delivered, and retried, is `delivery.ts`.
 *
 * They speak on the days the week in force makes due, and on no other: the
 * worker runs them every day at their hour, and on the driver's day or a rest
 * day each answers that it had nothing to say. The week is dated and changed
 * from the screens, so the day is judged when the reminder runs rather than
 * compiled into the schedule.
 */

/** A reminder's answer on a day the week in force does not make due. */
async function offDay(job: string, day: BusinessDay): Promise<JobOutcome | null> {
  const kind = await kindOfDay(day);
  return kind === DayKind.DUE ? null : { job, day, recipients: 0, details: { offDay: kind } };
}

/**
 * Evening: tell the managers which motorcycles have nothing recorded.
 *
 * Deliberately silent when everything is in. A reminder that arrives every day
 * regardless stops being read within a week.
 *
 * `day` is the day the reminder is about. A catch-up after midnight is about
 * yesterday, and says so with the date rather than "today"; it links to that
 * day's entry screen.
 */
export async function remindMissingRevenue(day?: BusinessDay): Promise<JobOutcome> {
  const job = "remind-missing-revenue";
  const today = await currentBusinessDay();
  const asOf = day ?? today;
  const off = await offDay(job, asOf);
  if (off) return off;
  const missing = await motorcyclesMissingRevenue(asOf);
  if (missing.length === 0) {
    return { job, day: asOf, recipients: 0, details: { missing: 0 } };
  }

  const tally = await notifyManagers(job, asOf, async (locale) => {
    const t = await createTranslator(locale, "notifications");
    const count = missing.length;
    // A push about today carries the bare path: it is tapped the evening it
    // buzzes, and `/today` is the one page the device keeps for no network.
    return asOf === today
      ? { title: t("missingEntryTitle"), body: t("missingEntryBody", { count }), url: "/today" }
      : {
          title: t("missingEntryTitle"),
          body: t("missingEntryBodyOn", { count, date: spokenDay(asOf, locale) }),
          url: `/today?day=${asOf}`,
        };
  });

  return settle(job, asOf, tally, { missing: missing.length });
}

/**
 * Evening: tell the managers which debts are past their due date.
 *
 * Silent when nothing is late — a daily ping about zero overdue debts would be
 * ignored within a week, and the debts screen already says "nothing late".
 *
 * Reads what is still owed and nothing else: a settled or voided debt can never
 * be overdue, and the repayments behind an open one are not needed to say so.
 */
export async function remindOverdueDebts(day?: BusinessDay): Promise<JobOutcome> {
  const job = "remind-overdue-debts";
  const asOf = day ?? (await currentBusinessDay());
  const off = await offDay(job, asOf);
  if (off) return off;
  const late = (await listOutstandingDebts()).filter((debt) => isOverdue(debtDue(debt), asOf));
  if (late.length === 0) {
    return { job, day: asOf, recipients: 0, details: { overdue: 0 } };
  }

  const tally = await notifyManagers(job, asOf, async (locale) => {
    const t = await createTranslator(locale, "notifications");
    return {
      title: t("overdueDebtTitle"),
      body: t("overdueDebtBody", { count: late.length }),
      url: "/debts",
    };
  });

  return settle(job, asOf, tally, { overdue: late.length });
}

/**
 * Morning: tell the managers what needs doing about the fleet today — the
 * tasks that are late or due today, and the motorcycles on the road whose
 * papers have run out, are about to, or were never recorded (insurance
 * and a driver's licence above all).
 *
 * Silent when there is nothing to do. It links to the day's page, which
 * carries both lists above the takings. The tasks of a motorcycle that has
 * left the fleet, or of a driver who has, are not counted (`taskCounts`).
 *
 * Before it counts, it opens the renewal task of every insurance that has
 * entered its warning window (`openRenewalTasks`): the follow-up time brings,
 * written by the worker and saying so. A retry of the job opens none twice.
 */
export async function remindFleetAttention(day?: BusinessDay): Promise<JobOutcome> {
  const job = "remind-fleet-attention";
  const asOf = day ?? (await currentBusinessDay());
  // Renewals follow the calendar, not the week: a paper runs out on a rest
  // day as on any other.
  const renewals = await openRenewalTasks(asOf);
  const off = await offDay(job, asOf);
  if (off) return { ...off, details: { ...off.details, renewals } };
  const [counts, alerts, licenceAlerts] = await Promise.all([
    taskCounts(asOf),
    fleetPaperAlerts(asOf),
    driverPaperAlerts(asOf),
  ]);
  const tasks = counts.overdue + counts.dueToday;
  const motorcycles = new Set(alerts.map((alert) => alert.motorcycleId)).size;
  const drivers = new Set(licenceAlerts.map((alert) => alert.driverId)).size;
  if (tasks === 0 && motorcycles === 0 && drivers === 0) {
    return {
      job,
      day: asOf,
      recipients: 0,
      details: { tasks: 0, motorcycles: 0, drivers: 0, renewals },
    };
  }

  const tally = await notifyManagers(job, asOf, async (locale) => {
    const t = await createTranslator(locale, "notifications");
    const lines = [
      ...(tasks > 0 ? [t("attentionTasks", { count: tasks })] : []),
      ...(motorcycles > 0 ? [t("attentionPapers", { count: motorcycles })] : []),
      ...(drivers > 0 ? [t("attentionDriverPapers", { count: drivers })] : []),
    ];
    return { title: t("attentionTitle"), body: lines.join(" "), url: "/today" };
  });

  return settle(job, asOf, tally, { tasks, motorcycles, drivers, renewals });
}
