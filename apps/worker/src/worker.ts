/**
 * The worker's life: become the one worker, read the terms, run the
 * schedule, stop without cutting a job in half.
 *
 * Boot, in order: the checks that must pass before anything connects, the
 * scheduler lock (or a wait as a standby), the operating terms and the
 * settings the reminders' hours are in, then whatever is due and a look every
 * minute (`runner.ts`). When the fleet's day turns, the first look of the new
 * day reads the terms and the settings again: a reminder hour changed
 * yesterday is dated from today, and today is when this process learns it. Everything that touches the
 * world — the clock, the lock, the database, the heartbeat, the process's
 * exit — is handed in by `main.ts`, so a failed boot, a lost lock and a stop
 * mid-job are tested here without a database, a process to end or a real
 * time of day.
 */

import { businessDayOf, todayIn, type BusinessDay } from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import type { Log } from "@mtm/platform/observability";
import { acquireLeadership, type Leadership } from "./leadership";
import type { Liveness } from "./liveness";
import { type Capture, type JobHandler, JobRunner, type SchedulerStore } from "./runner";
import { type JobName, type OperatingScheduleTerms, type ScheduledJob } from "./schedule";

/** The waits a deployment depends on; `main.ts` says why each is what it is. */
interface WorkerTiming {
  /** How many times to read the operating terms before giving up. */
  readonly bootAttempts: number;
  /** Between those reads, and between asks for a lock the database cannot answer. */
  readonly bootRetryMs: number;
  /** Between asks while another worker holds the lock. */
  readonly standbyPollMs: number;
  /** How often a standby says, in the log, that it still is one. */
  readonly standbyReminderMs: number;
  /** How long a stop waits for a job that is already running. */
  readonly shutdownGraceMs: number;
}

export interface LoadedSchedule {
  readonly terms: OperatingScheduleTerms;
  readonly schedule: readonly ScheduledJob[];
}

export interface WorkerOptions {
  /** What must hold before anything connects, and the error reporter's start. */
  readonly prepare: () => Promise<void>;
  /** The scheduler lock, or null while another worker holds it; `onLost` if it goes. */
  readonly acquire: (onLost: (reason: Error) => void) => Promise<Leadership | null>;
  /**
   * The full schedule to run. Multi-fleet deployments return one job per
   * fleet plus the platform purges; a single-fleet test builds from terms
   * and settings via `buildSchedule`.
   */
  readonly loadSchedule: () => Promise<LoadedSchedule>;
  readonly store: SchedulerStore;
  readonly handlers: Readonly<Record<JobName, JobHandler>>;
  readonly liveness: Pick<Liveness, "beat">;
  /** Closes the database pool. Called after the lock is handed back. */
  readonly close: () => Promise<void>;
  readonly exit: (code: number) => void;
  readonly log: Log;
  readonly capture: Capture;
  readonly sleep: (ms: number) => Promise<void>;
  /**
   * The one clock: the day the start line names, every decision the schedule
   * makes, and the standby's reminders. `main.ts` is its only reader.
   */
  readonly now: () => Date;
  readonly timing: WorkerTiming;
}

export interface Worker {
  /** Boots and runs the schedule. A boot that fails stops the process non-zero. */
  start(): Promise<void>;
  /**
   * Stops without cutting a job in half.
   *
   * Nothing new starts, whatever is already running is given a moment to
   * finish, then the lock is released — so a standby can take over at once —
   * and the pool is closed. Exiting on the signal alone left an open
   * transaction for PostgreSQL to roll back and an abandoned connection to
   * time out.
   *
   * A lost lock stops the same way but exits non-zero: another worker may
   * already be running the schedule, and the restart that follows contends for
   * the lock again rather than assuming it.
   */
  stop(reason: string, exitCode?: number): Promise<void>;
}

/** Reads the operating terms, waiting out a database that is not ready yet. */
async function loadTermsWithRetry<T>(
  load: () => Promise<T>,
  options: Pick<WorkerOptions, "log" | "sleep"> & {
    readonly attempts: number;
    readonly retryMs: number;
  },
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      return await load();
    } catch (error) {
      lastError = error;
      options.log("warn", "worker.boot.retry", {
        attempt,
        of: options.attempts,
        error: errorName(error),
      });
      if (attempt < options.attempts) await options.sleep(options.retryMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("worker_boot_failed");
}

export function createWorker(options: WorkerOptions): Worker {
  const { log, timing } = options;
  let stopping = false;
  let runner: JobRunner | undefined;
  let lock: Leadership | null = null;

  async function boot(): Promise<void> {
    await options.prepare();

    lock = await acquireLeadership({
      acquire: () =>
        options.acquire((reason) => {
          options.capture(reason, { phase: "lock" }, "worker.lock.lost");
          void stop("lock-lost", 1);
        }),
      log,
      // A standby is alive too: each poll is a heartbeat.
      sleep: (ms) => {
        void options.liveness.beat();
        return options.sleep(ms);
      },
      shouldStop: () => stopping,
      now: () => options.now().getTime(),
      standbyPollMs: timing.standbyPollMs,
      unreachableRetryMs: timing.bootRetryMs,
      standbyReminderMs: timing.standbyReminderMs,
    });
    if (!lock) return;

    const loaded = await loadTermsWithRetry(() => options.loadSchedule(), {
      log,
      sleep: options.sleep,
      attempts: timing.bootAttempts,
      retryMs: timing.bootRetryMs,
    });
    // A stop that arrived while the terms were loading must not start anything.
    if (stopping) return;

    let { terms } = loaded;
    let scheduledDay: BusinessDay = todayIn(terms, options.now());
    const scheduler: JobRunner = new JobRunner({
      jobs: loaded.schedule,
      handlers: options.handlers,
      store: options.store,
      log,
      capture: options.capture,
      now: options.now,
      onTick: () => void options.liveness.beat(scheduler.failingJobs()),
      // The first look of each civil day (in the first fleet's zone) reloads
      // every fleet's schedule — new signups, changed reminder hours — before
      // that minute's look. A read that fails keeps yesterday's schedule.
      beforeTick: async (now) => {
        if (businessDayOf(now, terms.timeZone) === scheduledDay) return;
        try {
          const next = await options.loadSchedule();
          scheduler.reschedule(next.schedule);
          terms = next.terms;
          scheduledDay = todayIn(terms, now);
          log("info", "worker.schedule.read", {
            timezone: terms.timeZone,
            businessDay: scheduledDay,
            jobs: next.schedule.length,
          });
        } catch (error) {
          log("warn", "worker.schedule.stale", { error: errorName(error) });
        }
      },
    });
    runner = scheduler;
    log("info", "worker.started", {
      timezone: terms.timeZone,
      businessDay: scheduledDay,
      jobs: loaded.schedule.length,
    });
    await scheduler.start();
  }

  async function start(): Promise<void> {
    try {
      await boot();
    } catch (error) {
      // A boot cut short by a stop — the pool closed under a read of the
      // terms — is the stop, not a failure to report.
      if (stopping) return;
      options.capture(error, { phase: "boot" }, "worker.failed");
      await options.liveness.beat(["worker-boot"]);
      await stop("boot-failed", 1);
    }
  }

  async function stop(reason: string, exitCode = 0): Promise<void> {
    if (stopping) return;
    stopping = true;
    log("info", "worker.stopping", { reason, running: runner?.running ?? 0 });

    if (runner) {
      runner.stop();
      const finished = await runner.drain(timing.shutdownGraceMs);
      if (!finished) log("warn", "worker.stopping.abandoned", { running: runner.running });
    }

    await lock?.release().catch(() => undefined);
    await options.close().catch(() => undefined);
    log("info", "worker.stopped", { reason });
    options.exit(exitCode);
  }

  return { start, stop };
}
