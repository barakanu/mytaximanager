import { describe, expect, it } from "vitest";
import {
  DEFAULT_FLEET_SETTINGS,
  type FleetSettings,
  OPERATION,
  type Weekday,
  rescheduleReminders,
  toBusinessDay,
} from "@mtm/domain";
import {
  afterFailure,
  afterSuccess,
  buildSchedule,
  decide,
  giveUpAt,
  jobKeyOf,
  mostRecentSlot,
  retryDelayMs,
  type JobName,
  type JobState,
  type ScheduledJob,
  type Slot,
} from "./schedule";

const UTC_PLUS_ONE = "Etc/GMT-1"; // UTC+1 year-round
const MONDAY_TO_SATURDAY: readonly Weekday[] = [1, 2, 3, 4, 5, 6];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * A job of the schedule. The reminders run every day and let the week in force
 * decide whether they speak; the slot engine is exercised on them here with a
 * timing that names some days — as the digest's does — so walking back over
 * the days a timing leaves out stays proven.
 */
function jobOf(
  name: JobName,
  timeZone = UTC_PLUS_ONE,
  days: readonly Weekday[] = MONDAY_TO_SATURDAY,
  settings: FleetSettings = DEFAULT_FLEET_SETTINGS,
): ScheduledJob {
  const job = buildSchedule({ timeZone }, settings).find((entry) => entry.name === name);
  if (!job) throw new Error(`no job ${name}`);
  return name.startsWith("remind-")
    ? { ...job, timingOn: (day) => ({ ...job.timingOn(day), days }) }
    : job;
}

/** A job that names no day at all. */
function neverDue(job: ScheduledJob): ScheduledJob {
  return { ...job, timingOn: (day) => ({ ...job.timingOn(day), days: [] }) };
}

const NEVER_RUN: JobState | undefined = undefined;

function succeededAt(slotAt: string): JobState {
  return {
    lastSucceededSlotAt: new Date(slotAt),
    failedSlotAt: null,
    failedAttempts: 0,
    nextAttemptAt: null,
  };
}

describe("buildSchedule", () => {
  it("registers every job the process is responsible for, in the fleet's zone", () => {
    const jobs = buildSchedule(OPERATION, DEFAULT_FLEET_SETTINGS);
    expect(jobs.map((job) => job.name)).toEqual([
      "remind-missing-revenue",
      "remind-overdue-debts",
      "remind-fleet-attention",
      "remind-billing",
      "weekly-digest",
      "purge-sessions",
      "purge-ephemera",
      "purge-object-deletions",
    ]);
    for (const job of jobs) expect(job.timezone).toBe(OPERATION.timeZone);
    expect(jobs.every((job) => job.key && jobKeyOf(job) === job.key)).toBe(true);
    expect(jobKeyOf({ name: "purge-sessions" })).toBe("purge-sessions");
  });

  it("runs the reminders every day, and leaves the week in force to say whether they speak", () => {
    const jobs = buildSchedule({ timeZone: UTC_PLUS_ONE }, DEFAULT_FLEET_SETTINGS);
    const day = toBusinessDay("2026-09-14");
    expect(jobs[0]!.timingOn(day)).toEqual({ hour: 19, minute: 0, days: "every" });
    expect(jobs[1]!.timingOn(day)).toEqual({ hour: 19, minute: 15, days: "every" });
    expect(jobs[2]!.timingOn(day)).toEqual({ hour: 7, minute: 30, days: "every" });
    expect(jobs[3]!.timingOn(day)).toEqual({ hour: 9, minute: 0, days: "every" });
    expect(jobs[4]!.timingOn(day)).toEqual({ hour: 8, minute: 0, days: [1] });
  });

  it("never lets a catch-up run into the job's next slot", () => {
    // If a job could still be catching up on one slot when the next one came
    // round, the same day could be reported twice. Measured over a fortnight
    // of real slots rather than asserted from the numbers above.
    // The reminders' lateness follows their hours, so it is held at the
    // hours a new database starts with and at hours a manager could choose.
    const late = {
      ...DEFAULT_FLEET_SETTINGS,
      missingRevenueRemindAt: 23 * 60 + 45,
      overdueDebtsRemindAt: 8 * 60 + 59,
      fleetAttentionRemindAt: 21 * 60,
    };
    for (const settings of [DEFAULT_FLEET_SETTINGS, late]) {
      const schedule = buildSchedule({ timeZone: UTC_PLUS_ONE }, settings);
      for (const job of schedule) {
        const slots = new Map<number, Slot>();
        for (let hour = 0; hour < 14 * 24; hour += 1) {
          const slot = mostRecentSlot(job, new Date(Date.UTC(2026, 8, 1) + hour * HOUR));
          if (slot) slots.set(slot.at.getTime(), slot);
        }
        const ordered = [...slots.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
        for (const [index, slot] of ordered.slice(0, -1).entries()) {
          const gap = ordered[index + 1]!.at.getTime() - slot.at.getTime();
          expect(job.latenessOf(slot), job.name).toBeLessThanOrEqual(gap);
        }
      }
    }
  });
});

describe("mostRecentSlot", () => {
  const reminder = jobOf("remind-missing-revenue");

  it("is today's slot once its minute has come", () => {
    // Monday 14 September, 19:00 local exactly.
    expect(mostRecentSlot(reminder, new Date("2026-09-14T18:00:00Z"))).toEqual({
      at: new Date("2026-09-14T18:00:00Z"),
      day: toBusinessDay("2026-09-14"),
    });
  });

  it("is the previous working day's slot until then", () => {
    // Monday 18:59 local: Saturday's reminder is still the latest; Sunday is
    // not a working day.
    expect(mostRecentSlot(reminder, new Date("2026-09-14T17:59:00Z"))).toEqual({
      at: new Date("2026-09-12T18:00:00Z"),
      day: toBusinessDay("2026-09-12"),
    });
  });

  it("keeps the evening's day after local midnight", () => {
    // 00:30 on Tuesday in UTC+1 is 23:30 on Monday in UTC. The slot is
    // Monday's, and so is the day the reminder is about.
    expect(mostRecentSlot(reminder, new Date("2026-09-14T23:30:00Z"))).toEqual({
      at: new Date("2026-09-14T18:00:00Z"),
      day: toBusinessDay("2026-09-14"),
    });
  });

  it("reaches back over a weekend nobody works", () => {
    const weekdays = jobOf("remind-missing-revenue", UTC_PLUS_ONE, [1, 2, 3, 4, 5]);
    // Sunday evening: Friday was the last working day.
    expect(mostRecentSlot(weekdays, new Date("2026-09-13T19:00:00Z"))?.day).toBe("2026-09-11");
  });

  it("finds last Monday's digest from anywhere in the week", () => {
    const digest = jobOf("weekly-digest");
    // Sunday 23:59 local, the last minute of the week.
    expect(mostRecentSlot(digest, new Date("2026-09-13T22:59:00Z"))).toEqual({
      at: new Date("2026-09-07T07:00:00Z"),
      day: toBusinessDay("2026-09-07"),
    });
    // Monday 07:59 local: this week's has not come yet.
    expect(mostRecentSlot(digest, new Date("2026-09-14T06:59:00Z"))?.day).toBe("2026-09-07");
    expect(mostRecentSlot(digest, new Date("2026-09-14T07:00:00Z"))?.day).toBe("2026-09-14");
  });

  it("reads the week in the fleet's zone when UTC is on another day", () => {
    const digest = jobOf("weekly-digest", "Asia/Tokyo");
    // Sunday 23:30 UTC is Monday 08:30 in Tokyo: this week's digest is due.
    expect(mostRecentSlot(digest, new Date("2026-09-13T23:30:00Z"))).toEqual({
      at: new Date("2026-09-13T23:00:00Z"),
      day: toBusinessDay("2026-09-14"),
    });
  });

  it("walks back through the hours, and across midnight, for an hourly job", () => {
    const hourly = jobOf("purge-object-deletions");
    expect(mostRecentSlot(hourly, new Date("2026-09-14T09:19:00Z"))?.at).toEqual(
      new Date("2026-09-14T08:20:00Z"),
    );
    expect(mostRecentSlot(hourly, new Date("2026-09-14T09:20:00Z"))?.at).toEqual(
      new Date("2026-09-14T09:20:00Z"),
    );
    // 00:05 local on the 14th: the latest was 23:20 on the 13th.
    expect(mostRecentSlot(hourly, new Date("2026-09-13T23:05:00Z"))).toEqual({
      at: new Date("2026-09-13T22:20:00Z"),
      day: toBusinessDay("2026-09-13"),
    });
  });

  it("is null for a job that names no day", () => {
    const never = neverDue(reminder);
    expect(mostRecentSlot(never, new Date("2026-09-14T20:00:00Z"))).toBeNull();
  });
});

describe("decide", () => {
  const reminder = jobOf("remind-missing-revenue");
  const digest = jobOf("weekly-digest");
  const purge = jobOf("purge-sessions");

  it("runs a slot that has come and has never been done", () => {
    expect(decide(reminder, NEVER_RUN, new Date("2026-09-14T18:00:30Z"))).toEqual({
      kind: "run",
      slot: { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") },
    });
  });

  it("does nothing when the most recent slot already succeeded", () => {
    const state = succeededAt("2026-09-14T18:00:00Z");
    expect(decide(reminder, state, new Date("2026-09-14T21:00:00Z"))).toEqual({ kind: "done" });
    // Nor before the next one, the following morning.
    expect(decide(reminder, state, new Date("2026-09-15T07:00:00Z"))).toEqual({ kind: "done" });
  });

  it("reads a success recorded before slots were, by when it finished", () => {
    // The migration backfills the slot with the finish time, a few seconds late.
    const legacy = succeededAt("2026-09-14T18:00:04Z");
    expect(decide(reminder, legacy, new Date("2026-09-14T21:00:00Z"))).toEqual({ kind: "done" });
    expect(decide(reminder, legacy, new Date("2026-09-15T18:00:00Z")).kind).toBe("run");
  });

  it("does nothing for a job that is never due", () => {
    const never = neverDue(reminder);
    expect(decide(never, NEVER_RUN, new Date("2026-09-14T20:00:00Z"))).toEqual({ kind: "done" });
  });

  it("catches up yesterday evening's reminder after a reboot past midnight", () => {
    // Worker down from 18:00 Monday to 01:00 Tuesday local; Saturday was the
    // last evening it ran.
    const state = succeededAt("2026-09-12T18:00:00Z");
    expect(decide(reminder, state, new Date("2026-09-15T00:00:00Z"))).toEqual({
      kind: "run",
      slot: { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") },
    });
  });

  it("stops catching up an evening reminder the next morning", () => {
    const state = succeededAt("2026-09-12T18:00:00Z");
    // 09:00 Tuesday local is exactly the limit; a minute later it is too late.
    expect(decide(reminder, state, new Date("2026-09-15T08:00:00Z")).kind).toBe("run");
    expect(decide(reminder, state, new Date("2026-09-15T08:01:00Z"))).toEqual({
      kind: "too-late",
      slot: { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") },
    });
  });

  it("never reminds about a day already two days old", () => {
    const mondaysOnly = jobOf("remind-missing-revenue", UTC_PLUS_ONE, [1]);
    // Wednesday 01:00 local, Monday's slot 30 hours ago.
    expect(decide(mondaysOnly, NEVER_RUN, new Date("2026-09-16T00:00:00Z")).kind).toBe("too-late");
  });

  it("sends Monday's digest on Tuesday when the worker was down on Monday", () => {
    const lastWeek = succeededAt("2026-09-07T07:00:00Z");
    expect(decide(digest, lastWeek, new Date("2026-09-15T09:00:00Z"))).toEqual({
      kind: "run",
      slot: { at: new Date("2026-09-14T07:00:00Z"), day: toBusinessDay("2026-09-14") },
    });
  });

  it("gives up on the digest on Thursday morning", () => {
    const lastWeek = succeededAt("2026-09-07T07:00:00Z");
    expect(decide(digest, lastWeek, new Date("2026-09-17T07:00:00Z")).kind).toBe("run");
    expect(decide(digest, lastWeek, new Date("2026-09-17T07:00:01Z")).kind).toBe("too-late");
  });

  it("always makes good a missed night's purge", () => {
    const twoNightsAgo = succeededAt("2026-09-12T02:30:00Z");
    for (const hour of [0, 6, 12, 23]) {
      const now = new Date(Date.UTC(2026, 8, 14, hour, 45));
      expect(decide(purge, twoNightsAgo, now).kind).toBe("run");
    }
  });

  it("holds a failed slot back until its retry is due, then runs it", () => {
    const failing: JobState = {
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: new Date("2026-09-14T18:00:00Z"),
      failedAttempts: 2,
      nextAttemptAt: new Date("2026-09-14T18:04:00Z"),
    };
    expect(decide(reminder, failing, new Date("2026-09-14T18:03:00Z"))).toEqual({
      kind: "backoff",
      slot: { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") },
      until: new Date("2026-09-14T18:04:00Z"),
    });
    expect(decide(reminder, failing, new Date("2026-09-14T18:04:00Z")).kind).toBe("run");
  });

  it("does not let an old slot's backoff hold back a new slot", () => {
    const failedSaturday: JobState = {
      lastSucceededSlotAt: null,
      failedSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedAttempts: 9,
      nextAttemptAt: new Date("2026-09-15T00:00:00Z"),
    };
    expect(decide(reminder, failedSaturday, new Date("2026-09-14T18:01:00Z")).kind).toBe("run");
  });
});

describe("retries", () => {
  const slot = { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") };
  const now = new Date("2026-09-14T18:00:10Z");

  it("backs off from one minute, doubling, to at most thirty", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 12].map(retryDelayMs)).toEqual([
      60_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000,
    ]);
  });

  it("counts failures per slot and keeps the last success", () => {
    const first = afterFailure(succeededAt("2026-09-12T18:00:00Z"), slot, now);
    expect(first).toEqual({
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: slot.at,
      failedAttempts: 1,
      nextAttemptAt: new Date(now.getTime() + 60_000),
    });

    const second = afterFailure(first, slot, now);
    expect(second.failedAttempts).toBe(2);
    expect(second.nextAttemptAt).toEqual(new Date(now.getTime() + 120_000));

    const nextDay = { at: new Date("2026-09-15T18:00:00Z"), day: toBusinessDay("2026-09-15") };
    expect(afterFailure(second, nextDay, now).failedAttempts).toBe(1);
    expect(afterFailure(undefined, slot, now).lastSucceededSlotAt).toBeNull();
  });

  it("clears failures on success", () => {
    expect(afterSuccess(slot)).toEqual({
      lastSucceededSlotAt: slot.at,
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
  });

  it("gives up at the slot plus the job's lateness", () => {
    expect(giveUpAt(jobOf("remind-missing-revenue"), slot)).toEqual(
      new Date(slot.at.getTime() + 14 * HOUR),
    );
    const monday = { at: new Date("2026-09-14T07:00:00Z"), day: toBusinessDay("2026-09-14") };
    expect(giveUpAt(jobOf("weekly-digest"), monday)).toEqual(
      new Date(monday.at.getTime() + 3 * DAY),
    );
  });

  it("keeps an evening reminder until 09:00 the next morning, whatever its hour", () => {
    const at = (minutes: number) =>
      jobOf("remind-missing-revenue", UTC_PLUS_ONE, MONDAY_TO_SATURDAY, {
        ...DEFAULT_FLEET_SETTINGS,
        missingRevenueRemindAt: minutes,
      });
    const monday = toBusinessDay("2026-09-14");
    // 21:00 local (20:00 UTC): twelve hours, to 09:00 on Tuesday.
    expect(giveUpAt(at(21 * 60), { at: new Date("2026-09-14T20:00:00Z"), day: monday })).toEqual(
      new Date("2026-09-15T08:00:00Z"),
    );
    // 08:00 local: an hour, to 09:00 the same morning.
    expect(giveUpAt(at(8 * 60), { at: new Date("2026-09-14T07:00:00Z"), day: monday })).toEqual(
      new Date("2026-09-14T08:00:00Z"),
    );
    // 09:00 local: the next 09:00 is tomorrow's, a whole day on.
    expect(giveUpAt(at(9 * 60), { at: new Date("2026-09-14T08:00:00Z"), day: monday })).toEqual(
      new Date("2026-09-15T08:00:00Z"),
    );
  });

  it("keeps the morning reminder six hours, and never into the next day", () => {
    const at = (minutes: number) =>
      jobOf("remind-fleet-attention", UTC_PLUS_ONE, MONDAY_TO_SATURDAY, {
        ...DEFAULT_FLEET_SETTINGS,
        fleetAttentionRemindAt: minutes,
      });
    const monday = toBusinessDay("2026-09-14");
    expect(
      giveUpAt(at(7 * 60 + 30), { at: new Date("2026-09-14T06:30:00Z"), day: monday }),
    ).toEqual(new Date("2026-09-14T12:30:00Z"));
    // 21:00 local: three hours, to midnight.
    expect(giveUpAt(at(21 * 60), { at: new Date("2026-09-14T20:00:00Z"), day: monday })).toEqual(
      new Date("2026-09-14T23:00:00Z"),
    );
  });
});

describe("a reminder hour changed during the day", () => {
  // Monday 14 September, noon in UTC+1: the evening reminder is moved
  // from 19:00 to 20:30. The change is dated from Tuesday.
  const changed: FleetSettings = {
    ...DEFAULT_FLEET_SETTINGS,
    ...rescheduleReminders(
      DEFAULT_FLEET_SETTINGS,
      { missingRevenue: 20 * 60 + 30, overdueDebts: 19 * 60 + 15, fleetAttention: 7 * 60 + 30 },
      toBusinessDay("2026-09-14"),
    ),
  };
  const reminder = jobOf("remind-missing-revenue", UTC_PLUS_ONE, MONDAY_TO_SATURDAY, changed);

  it("keeps today's slot at today's hour, even for a worker that reads it after the change", () => {
    // 19:00 local on Monday: the slot is due, at the hour in force that day.
    expect(decide(reminder, NEVER_RUN, new Date("2026-09-14T18:00:30Z"))).toEqual({
      kind: "run",
      slot: { at: new Date("2026-09-14T18:00:00Z"), day: toBusinessDay("2026-09-14") },
    });
    // Sent at 19:00: nothing more that evening, not at 20:30 either.
    const sent = succeededAt("2026-09-14T18:00:00Z");
    expect(decide(reminder, sent, new Date("2026-09-14T19:31:00Z"))).toEqual({ kind: "done" });
  });

  it("moves the slot from tomorrow", () => {
    const sent = succeededAt("2026-09-14T18:00:00Z");
    // Tuesday 19:00 local: nothing yet; 20:30 local: Tuesday's slot.
    expect(decide(reminder, sent, new Date("2026-09-15T18:00:30Z"))).toEqual({ kind: "done" });
    expect(decide(reminder, sent, new Date("2026-09-15T19:30:30Z"))).toEqual({
      kind: "run",
      slot: { at: new Date("2026-09-15T19:30:00Z"), day: toBusinessDay("2026-09-15") },
    });
  });

  it("never sends a day's reminder twice when a day is read at another hour", () => {
    // A day's success recorded at 19:00 satisfies the same day read at 20:30.
    const readLater = jobOf("remind-missing-revenue", UTC_PLUS_ONE, MONDAY_TO_SATURDAY, {
      ...DEFAULT_FLEET_SETTINGS,
      missingRevenueRemindAt: 20 * 60 + 30,
    });
    const sent = succeededAt("2026-09-14T18:00:00Z");
    expect(decide(readLater, sent, new Date("2026-09-14T19:31:00Z"))).toEqual({ kind: "done" });
    // The next day is still due.
    expect(decide(readLater, sent, new Date("2026-09-15T19:31:00Z")).kind).toBe("run");
  });

  it("still tells an hourly job's slots apart within a day", () => {
    const hourly = jobOf("purge-object-deletions");
    const done = succeededAt("2026-09-14T08:20:00Z");
    expect(decide(hourly, done, new Date("2026-09-14T09:21:00Z")).kind).toBe("run");
  });
});
