/**
 * When each job is due, and whether it should run now.
 *
 * Pure, so every decision can be unit-tested without starting the process or
 * touching Postgres. `runner.ts` feeds it the clock and the stored state;
 * `worker.ts` only wires the two together.
 *
 * The model is a slot: the instant a job was due, in the operation's time zone
 * (Monday 08:00 at UTC+1 is Monday 07:00 UTC). At any moment a job has a
 * most recent slot. The job runs when that slot has no recorded success and is
 * not yet older than the job's maximum lateness; a failed run is retried with
 * backoff until then. Firing on time, catching up after downtime — across
 * midnight, across a weekend — and retrying a failure are one rule, not three.
 *
 * The three reminders are due at the hours a manager sets (`FleetSettings`),
 * and those hours are dated: a change made during a day applies from the next
 * one (`reminderTimesOn`), so each day's slot is read at the hour in force
 * that day. Today's slot never moves under a reminder already sent, nor jumps
 * past one not yet due.
 */

import {
  LEGACY_FLEET_ID,
  addDays,
  businessDayOf,
  isWorkingDay,
  reminderTimesOn,
  zonedInstant,
  type BusinessDay,
  type FleetSettings,
  type MinuteOfDay,
  type OperatingTerms,
  type Weekday,
} from "@mtm/domain";

/**
 * The term a schedule reads: the fleet's zone. Which days owe the takings is
 * the week in force, dated and changed from the screens, so the reminders run
 * every day and each says nothing on a day the week does not make due
 * (`notifications/reminders.ts` in the services).
 */
export type OperatingScheduleTerms = Pick<OperatingTerms, "timeZone">;

export type JobName =
  | "remind-missing-revenue"
  | "remind-overdue-debts"
  | "remind-fleet-attention"
  | "remind-billing"
  | "weekly-digest"
  | "purge-sessions"
  | "purge-ephemera"
  | "purge-object-deletions";

interface JobTiming {
  /** Local hour 0–23, or every hour. */
  readonly hour: number | "every";
  readonly minute: number;
  /** Local days of the week, or every day. */
  readonly days: readonly Weekday[] | "every";
}

export interface ScheduledJob {
  readonly name: JobName;
  /**
   * Unique state key. Fleet jobs are `fleet:<id>:<name>`; platform purges are
   * `platform:<name>`. Defaults to `name` for older single-fleet schedules.
   */
  readonly key?: string;
  /** Set on a per-fleet job so the handler can enter that fleet before work. */
  readonly fleetId?: string;
  /** When the job is due on a day: fixed for most, the hour in force that day for a reminder. */
  readonly timingOn: (day: BusinessDay) => JobTiming;
  readonly timezone: string;
  /**
   * How long after a slot a missed or failing run is still worth doing. Past
   * this, the slot is abandoned and the job waits for its next one.
   */
  readonly latenessOf: (slot: Slot) => number;
}

/** State / in-flight key for a scheduled job. */
export function jobKeyOf(job: Pick<ScheduledJob, "name" | "key">): string {
  return job.key ?? job.name;
}

const PLATFORM_JOB_NAMES = [
  "purge-sessions",
  "purge-ephemera",
  "purge-object-deletions",
] as const satisfies readonly JobName[];

const FLEET_JOB_NAMES = [
  "remind-missing-revenue",
  "remind-overdue-debts",
  "remind-fleet-attention",
  "remind-billing",
  "weekly-digest",
] as const satisfies readonly JobName[];

/** Jobs that nudge writing the books — skipped when the fleet may not write. */
export const OPERATIONAL_FLEET_JOBS = new Set<JobName>([
  "remind-missing-revenue",
  "remind-overdue-debts",
  "remind-fleet-attention",
  "weekly-digest",
]);

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MINUTES_PER_DAY = 24 * 60;

/** When the day's own entries have started, and an evening reminder stops being worth sending. */
const MORNING = 9 * 60;
/** How long the morning reminder is worth sending: past midday the day's page says the same. */
const MORNING_REMINDER_LATENESS_MS = 6 * HOUR_MS;

function timeOf(minutes: MinuteOfDay): { hour: number; minute: number } {
  return { hour: Math.floor(minutes / 60), minute: minutes % 60 };
}

/** Minutes from a time of day to the next `until`, strictly after it: a whole day at most. */
function minutesUntilNext(from: MinuteOfDay, until: MinuteOfDay): number {
  return (until - from + MINUTES_PER_DAY) % MINUTES_PER_DAY || MINUTES_PER_DAY;
}

/**
 * Builds every job the worker must keep running.
 *
 * The lateness of each is a judgement about when the message stops being
 * useful, written down here so it can be argued with. For the reminders it
 * follows the hour a manager chose, which is why it is not a setting of its
 * own:
 *
 * - The evening reminders (19:00 and 19:15 unless a manager says otherwise;
 *   the first is also the hour the screens count the day missing from,
 *   `lastOwedDay`) are caught up until 09:00 the next morning — fourteen
 *   hours for 19:00. A reboot after midnight still tells the manager about
 *   yesterday — dated, not "today" — but by mid-morning the day's own entries
 *   have started and the missing-days screen says the rest.
 * - The morning "to do" reminder (07:30 unless a manager says otherwise) is
 *   caught up for six hours, and never into the next day: past midday the
 *   day's page says the same thing to whoever opens it.
 * - The weekly digest (Monday 08:00) is caught up until Thursday 08:00. It is
 *   read as the start-of-week tally; by Thursday the next one is nearer.
 * - The daily purges catch up for a whole day, so a missed night is always
 *   made good: they are cheap, idempotent and nobody reads them.
 * - Object deletions are retried every hour; each queued object also carries
 *   its own backoff, so an hour is only how often the queue is looked at.
 */
/**
 * Reminders and the weekly digest for one fleet. Keys are prefixed so many
 * fleets share one runner without colliding state.
 */
export function buildFleetSchedule(
  terms: OperatingScheduleTerms,
  settings: FleetSettings,
  fleetId: string,
): readonly ScheduledJob[] {
  const timezone = terms.timeZone;
  const fixed = (timing: JobTiming) => () => timing;
  const within = (ms: number) => () => ms;
  const reminder = (
    at: (times: ReturnType<typeof reminderTimesOn>) => MinuteOfDay,
    lateness: (minutes: MinuteOfDay) => number,
  ): Pick<ScheduledJob, "timingOn" | "latenessOf"> => ({
    timingOn: (day) => ({ ...timeOf(at(reminderTimesOn(settings, day))), days: "every" }),
    latenessOf: (slot) => lateness(at(reminderTimesOn(settings, slot.day))),
  });
  const untilMorning = (minutes: MinuteOfDay) => minutesUntilNext(minutes, MORNING) * MINUTE_MS;
  const untilMidday = (minutes: MinuteOfDay) =>
    Math.min(MORNING_REMINDER_LATENESS_MS, (MINUTES_PER_DAY - minutes) * MINUTE_MS);
  const keyed = (
    name: (typeof FLEET_JOB_NAMES)[number],
    rest: Omit<ScheduledJob, "name" | "key" | "fleetId">,
  ) => ({
    name,
    key: `fleet:${fleetId}:${name}`,
    fleetId,
    ...rest,
  });

  return [
    keyed("remind-missing-revenue", {
      timezone,
      ...reminder((times) => times.missingRevenue, untilMorning),
    }),
    // After the takings by default: overdue debts cost more left alone than
    // a missing day entry.
    keyed("remind-overdue-debts", {
      timezone,
      ...reminder((times) => times.overdueDebts, untilMorning),
    }),
    // Morning, before the motorcycles leave: a late task or an expired paper is
    // something to act on during the day, not to read about in the evening.
    keyed("remind-fleet-attention", {
      timezone,
      ...reminder((times) => times.fleetAttention, untilMidday),
    }),
    // Morning: trial / paid-through nudges. Silent except on the reminder days.
    keyed("remind-billing", {
      timingOn: fixed({ hour: 9, minute: 0, days: "every" }),
      timezone,
      latenessOf: within(6 * HOUR_MS),
    }),
    keyed("weekly-digest", {
      timingOn: fixed({ hour: 8, minute: 0, days: [1] }),
      timezone,
      latenessOf: within(3 * DAY_MS),
    }),
  ];
}

/**
 * Purges that belong to no fleet. Timed in UTC so one deployment of many
 * fleets does not run them once per zone.
 */
export function buildPlatformSchedule(timezone = "UTC"): readonly ScheduledJob[] {
  const fixed = (timing: JobTiming) => () => timing;
  const within = (ms: number) => () => ms;
  const keyed = (
    name: (typeof PLATFORM_JOB_NAMES)[number],
    rest: Omit<ScheduledJob, "name" | "key">,
  ) => ({
    name,
    key: `platform:${name}`,
    ...rest,
  });

  return [
    keyed("purge-sessions", {
      timingOn: fixed({ hour: 3, minute: 30, days: "every" }),
      timezone,
      latenessOf: within(DAY_MS),
    }),
    keyed("purge-ephemera", {
      timingOn: fixed({ hour: 3, minute: 40, days: "every" }),
      timezone,
      latenessOf: within(DAY_MS),
    }),
    keyed("purge-object-deletions", {
      timingOn: fixed({ hour: "every", minute: 20, days: "every" }),
      timezone,
      latenessOf: within(HOUR_MS),
    }),
  ];
}

/**
 * One fleet's reminders plus the platform purges — what a single-fleet
 * deployment and the unit suites expect.
 */
export function buildSchedule(
  terms: OperatingScheduleTerms,
  settings: FleetSettings,
  fleetId = LEGACY_FLEET_ID,
): readonly ScheduledJob[] {
  return [
    ...buildFleetSchedule(terms, settings, fleetId),
    ...buildPlatformSchedule(terms.timeZone),
  ];
}

export interface Slot {
  /** When the job was due. */
  readonly at: Date;
  /** The fleet's calendar day the slot falls on — the day a job is about. */
  readonly day: BusinessDay;
}

const EVERY_HOUR_DESCENDING = Array.from({ length: 24 }, (_, index) => 23 - index);

/**
 * The latest slot at or before `now`, or null for a job that is never due.
 *
 * Walks back from today in the job's zone, a week at most: every timing is
 * due at least once a week unless it names no day at all. Each day is read
 * at its own timing, so a reminder whose hour changed yesterday finds
 * yesterday's slot at yesterday's hour.
 */
export function mostRecentSlot(job: ScheduledJob, now: Date): Slot | null {
  const today = businessDayOf(now, job.timezone);

  for (let back = 0; back <= 7; back += 1) {
    const day = addDays(today, -back);
    const { hour, minute, days } = job.timingOn(day);
    if (days !== "every" && !isWorkingDay(day, days)) continue;
    const hours = hour === "every" ? EVERY_HOUR_DESCENDING : [hour];
    for (const candidate of hours) {
      const at = zonedInstant(day, candidate, minute, job.timezone);
      if (at.getTime() <= now.getTime()) return { at, day };
    }
  }
  return null;
}

/** What the worker last knew about a job. Instants are slots, not run times. */
export interface JobState {
  readonly lastSucceededSlotAt: Date | null;
  readonly failedSlotAt: Date | null;
  readonly failedAttempts: number;
  readonly nextAttemptAt: Date | null;
}

export type Decision =
  /** The slot is due and nothing stands in the way. */
  | { readonly kind: "run"; readonly slot: Slot }
  /** Nothing to do: the most recent slot already succeeded, or there is none. */
  | { readonly kind: "done" }
  /** The slot failed and its next attempt is not due yet. */
  | { readonly kind: "backoff"; readonly slot: Slot; readonly until: Date }
  /** The slot was never done and is now too old to be worth doing. */
  | { readonly kind: "too-late"; readonly slot: Slot };

/**
 * Whether a recorded success satisfies a slot: one for that slot or a later
 * one — or, for a job due once a day, one for that same day, whatever hour
 * its slot was read at then. A reminder's hour is dated so that a day's slot
 * does not move; this is what keeps a day's reminder from being sent twice if
 * it ever did (a reboot reading a day at hours it no longer keeps).
 */
function satisfies(job: ScheduledJob, succeededSlotAt: Date, slot: Slot): boolean {
  if (succeededSlotAt.getTime() >= slot.at.getTime()) return true;
  return (
    job.timingOn(slot.day).hour !== "every" &&
    businessDayOf(succeededSlotAt, job.timezone) >= slot.day
  );
}

export function decide(job: ScheduledJob, state: JobState | undefined, now: Date): Decision {
  const slot = mostRecentSlot(job, now);
  if (!slot) return { kind: "done" };

  const succeeded = state?.lastSucceededSlotAt;
  if (succeeded && satisfies(job, succeeded, slot)) return { kind: "done" };

  if (now.getTime() - slot.at.getTime() > job.latenessOf(slot)) return { kind: "too-late", slot };

  const retryAt = state?.nextAttemptAt;
  if (
    state?.failedSlotAt?.getTime() === slot.at.getTime() &&
    retryAt &&
    retryAt.getTime() > now.getTime()
  ) {
    return { kind: "backoff", slot, until: retryAt };
  }
  return { kind: "run", slot };
}

/** Retries after one minute, doubling, never more than thirty minutes apart. */
export function retryDelayMs(failedAttempts: number): number {
  const exponent = Math.max(0, failedAttempts - 1);
  return Math.min(MINUTE_MS * 2 ** exponent, 30 * MINUTE_MS);
}

/** The state after a run for `slot` failed at `now`. */
export function afterFailure(state: JobState | undefined, slot: Slot, now: Date): JobState {
  const sameSlot = state?.failedSlotAt?.getTime() === slot.at.getTime();
  const failedAttempts = sameSlot && state ? state.failedAttempts + 1 : 1;
  return {
    lastSucceededSlotAt: state?.lastSucceededSlotAt ?? null,
    failedSlotAt: slot.at,
    failedAttempts,
    nextAttemptAt: new Date(now.getTime() + retryDelayMs(failedAttempts)),
  };
}

/** The state after a run for `slot` succeeded. */
export function afterSuccess(slot: Slot): JobState {
  return {
    lastSucceededSlotAt: slot.at,
    failedSlotAt: null,
    failedAttempts: 0,
    nextAttemptAt: null,
  };
}

/** The instant past which a slot is abandoned. */
export function giveUpAt(job: ScheduledJob, slot: Slot): Date {
  return new Date(slot.at.getTime() + job.latenessOf(slot));
}
