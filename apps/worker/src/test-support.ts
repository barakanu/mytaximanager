/**
 * What the worker's suites share: a schedule to run, a store that remembers
 * in memory, a handler for every job, and a runner wired to a fake log.
 *
 * Test support, imported only by `*.test.ts`; outside the files coverage
 * measures (`vitest.config.ts` names them).
 */

import { fakeLog } from "@mtm/platform/observability/testing";
import {
  type JobFailureRecord,
  type JobHandler,
  JobRunner,
  type JobRunnerOptions,
  type SchedulerStore,
} from "./runner";
import { DEFAULT_FLEET_SETTINGS } from "@mtm/domain";
import { buildSchedule, type JobName, type JobState, type ScheduledJob } from "./schedule";

export const ZONE = "Etc/GMT-1";
/**
 * The schedule, with the reminders on a Monday-to-Saturday timing. The worker
 * runs them every day and the week in force decides whether they speak; the
 * runner is exercised here on a timing that leaves a day out, as the digest's
 * does, so a catch-up across it stays proven.
 */
export const SCHEDULE: readonly ScheduledJob[] = buildSchedule(
  { timeZone: ZONE },
  DEFAULT_FLEET_SETTINGS,
).map((job) =>
  job.name.startsWith("remind-")
    ? {
        ...job,
        timingOn: (day) => ({ ...job.timingOn(day), days: [1, 2, 3, 4, 5, 6] }),
      }
    : job,
);

/** One job of the schedule, by name, not position: a job added must not shift these. */
export function scheduled(name: JobName): ScheduledJob {
  const job = SCHEDULE.find((candidate) => candidate.name === name);
  if (!job) throw new Error(`${name} is not in the schedule`);
  return job;
}

export class FakeStore implements SchedulerStore {
  states = new Map<string, JobState>();
  successes: { job: string; slotAt: Date; finishedAt: Date }[] = [];
  failures: { job: string; failure: JobFailureRecord }[] = [];
  refuseWrites = false;

  async load() {
    return new Map(this.states);
  }
  async recordSuccess(job: string, slotAt: Date, finishedAt: Date) {
    if (this.refuseWrites) throw new TypeError("store down");
    this.successes.push({ job, slotAt, finishedAt });
  }
  async recordFailure(job: string, failure: JobFailureRecord) {
    if (this.refuseWrites) throw new TypeError("store down");
    this.failures.push({ job, failure });
  }
}

/**
 * A handler for every job the schedule can name, as the options require: the
 * ones given, and for the rest `otherwise` — by default one that says it was
 * never meant to run.
 */
export function handlersFor(
  given: Partial<Record<JobName, JobHandler>>,
  otherwise: JobHandler = async (slot) => {
    throw new Error(`not scheduled in this test (${slot.day})`);
  },
): JobRunnerOptions["handlers"] {
  return {
    "remind-missing-revenue": otherwise,
    "remind-overdue-debts": otherwise,
    "remind-fleet-attention": otherwise,
    "remind-billing": otherwise,
    "weekly-digest": otherwise,
    "purge-sessions": otherwise,
    "purge-ephemera": otherwise,
    "purge-object-deletions": otherwise,
    ...given,
  };
}

/** A runner over `jobs` on a clock the test moves, writing to a fake log. */
export function runnerHarness(options: {
  jobs?: readonly ScheduledJob[];
  handlers: Partial<Record<JobName, JobHandler>>;
  now: string;
  store?: FakeStore;
}) {
  const clock = { now: new Date(options.now) };
  const store = options.store ?? new FakeStore();
  const recorder = fakeLog();
  const runner = new JobRunner({
    jobs: options.jobs ?? [scheduled("remind-missing-revenue")],
    handlers: handlersFor(options.handlers),
    store,
    now: () => clock.now,
    log: recorder.log,
    capture: recorder.capture,
  });
  const at = (iso: string) => {
    clock.now = new Date(iso);
  };
  return {
    runner,
    store,
    at,
    lines: recorder.lines,
    named: recorder.named,
    reported: recorder.reported,
  };
}
