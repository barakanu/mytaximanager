/**
 * Runs whatever `schedule.ts` says is due, and remembers how it went.
 *
 * Once a minute, on the minute, every job is asked `decide`. A due job starts
 * unless it is already running; its outcome updates the in-memory state and is
 * written through to the store. The state is loaded once at start: the
 * scheduler lock guarantees this process is the only writer, so memory is
 * authoritative, and a store that refuses a write costs a log line — never a
 * second run in this process. The schedule itself may be replaced between two
 * looks (`reschedule`): the worker reads it again when the fleet's day turns,
 * before that minute's look (`beforeTick`).
 *
 * I/O is injected so the whole loop is testable with a fake clock and a fake
 * store.
 */

import { errorName } from "@mtm/domain/errors";
import type { Log } from "@mtm/platform/observability";
import { DeliveryIncompleteError } from "@mtm/services/job-outcome";
import {
  afterFailure,
  afterSuccess,
  decide,
  giveUpAt,
  jobKeyOf,
  type JobName,
  type JobState,
  type ScheduledJob,
  type Slot,
} from "./schedule";

export type JobHandler = (slot: Slot, job: ScheduledJob) => Promise<unknown>;

export interface JobFailureRecord {
  readonly slotAt: Date;
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly failedAt: Date;
  readonly error: string;
}

export interface SchedulerStore {
  load(): Promise<ReadonlyMap<string, JobState>>;
  recordSuccess(jobName: string, slotAt: Date, finishedAt: Date): Promise<void>;
  recordFailure(jobName: string, failure: JobFailureRecord): Promise<void>;
}

/** `captureException`: one error line named `event`, reported. */
export type Capture = (error: unknown, context: Record<string, unknown>, event?: string) => void;

export interface JobRunnerOptions {
  readonly jobs: readonly ScheduledJob[];
  /** One per job the schedule can name: a job nothing handles does not compile. */
  readonly handlers: Readonly<Record<JobName, JobHandler>>;
  readonly store: SchedulerStore;
  readonly log: Log;
  readonly capture: Capture;
  /** The one clock: every decision and the minute alignment read it. */
  readonly now: () => Date;
  /** Called on every tick that is not stopped: the loop's sign of life. */
  readonly onTick?: () => void;
  /**
   * Awaited before each minute's look, with the clock's reading. A throw is
   * reported and the look goes ahead on the schedule already held.
   */
  readonly beforeTick?: (now: Date) => Promise<void>;
}

const TICK_MS = 60_000;
/** Past the minute boundary, so a slot at :00 is never read a moment early. */
const TICK_OFFSET_MS = 1_000;

/**
 * What a failure carries beyond its class: what was delivered, when the job
 * failed for someone it could not reach. Known by the class the services throw,
 * so an error that merely has an `outcome` field says nothing here.
 */
function outcomeOf(error: unknown): { outcome?: DeliveryIncompleteError["outcome"] } {
  return error instanceof DeliveryIncompleteError ? { outcome: error.outcome } : {};
}

export class JobRunner {
  private readonly options: JobRunnerOptions;
  private jobs: readonly ScheduledJob[];
  private states = new Map<string, JobState>();
  private readonly inFlight = new Map<string, Promise<void>>();
  /** Slots already reported as abandoned, so the log says it once. */
  private readonly abandoned = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(options: JobRunnerOptions) {
    this.options = options;
    this.jobs = options.jobs;
  }

  private now(): Date {
    return this.options.now();
  }

  /** Loads the stored state, runs whatever is already due, then ticks every minute. */
  async start(): Promise<void> {
    this.states = new Map(await this.options.store.load());
    // Each run settles on its own (see `tick`); the loop never waits for one.
    void this.tick();
    this.scheduleNextTick();
  }

  /**
   * Replaces the schedule: the same jobs, read again — a reminder's hours, the
   * fleet's zone. The state stays: it is keyed by job and by slot, and a run
   * already started finishes as it began.
   */
  reschedule(jobs: readonly ScheduledJob[]): void {
    this.jobs = jobs;
  }

  /** Stops starting jobs. Running ones carry on; `drain` waits for them. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  get running(): number {
    return this.inFlight.size;
  }

  /** Resolves true once running jobs have finished, false if the wait ran out. */
  async drain(timeoutMs: number): Promise<boolean> {
    if (this.inFlight.size === 0) return true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const finished = await Promise.race([
      Promise.allSettled([...this.inFlight.values()]).then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    clearTimeout(timeout);
    return finished;
  }

  /** Jobs whose latest slot failed and has not since succeeded. */
  failingJobs(): string[] {
    return this.jobs
      .filter((job) => (this.states.get(jobKeyOf(job))?.failedAttempts ?? 0) > 0)
      .map((job) => jobKeyOf(job));
  }

  /** The state this process holds for a job. For tests and diagnostics. */
  stateOf(jobKey: string): JobState | undefined {
    return this.states.get(jobKey);
  }

  /**
   * Starts every job that is due and not already running. Returns the runs it
   * started, which the caller may await; the minute loop does not.
   */
  tick(): Promise<void>[] {
    const started: Promise<void>[] = [];
    if (this.stopped) return started;
    const now = this.now();

    for (const job of this.jobs) {
      const key = jobKeyOf(job);
      if (this.inFlight.has(key)) continue;
      const state = this.states.get(key);
      const decision = decide(job, state, now);

      if (decision.kind === "too-late") {
        this.reportAbandoned(job, decision.slot, state);
        continue;
      }
      if (decision.kind !== "run") continue;

      const run = this.run(job, decision.slot)
        .catch((error: unknown) => this.unexpected(error, { job: key, phase: "runner" }))
        .finally(() => {
          this.inFlight.delete(key);
        });
      this.inFlight.set(key, run);
      started.push(run);
    }
    this.signOfLife();
    return started;
  }

  /**
   * The tick's sign of life. Guarded like a run: it is called from the timer,
   * where a throw would escape as an uncaught exception and end the only
   * worker over a heartbeat.
   */
  private signOfLife(): void {
    try {
      this.options.onTick?.();
    } catch (error) {
      this.unexpected(error, { phase: "tick" });
    }
  }

  private scheduleNextTick(): void {
    if (this.stopped) return;
    const delay = TICK_MS - (this.now().getTime() % TICK_MS) + TICK_OFFSET_MS;
    this.timer = setTimeout(() => {
      void this.look();
      this.scheduleNextTick();
    }, delay);
  }

  /** One minute's look: whatever must come first, then the tick. */
  private async look(): Promise<void> {
    if (this.options.beforeTick) {
      try {
        await this.options.beforeTick(this.now());
      } catch (error) {
        this.unexpected(error, { phase: "before-tick" });
      }
    }
    void this.tick();
  }

  /**
   * A run that threw past its own handling: a log line that could not be
   * written, say, or a capture that failed. The outcome is already in memory;
   * what must not happen is an unhandled rejection, which ends the only worker.
   */
  private unexpected(error: unknown, context: Record<string, unknown>): void {
    try {
      this.options.capture(error, context);
    } catch {
      // Nothing is left to tell; the next tick carries on regardless.
    }
  }

  private reportAbandoned(job: ScheduledJob, slot: Slot, state: JobState | undefined): void {
    const key = jobKeyOf(job);
    const abandonedKey = `${key}@${slot.at.toISOString()}`;
    if (this.abandoned.has(abandonedKey)) return;
    this.abandoned.add(abandonedKey);

    const failedAttempts =
      state?.failedSlotAt?.getTime() === slot.at.getTime() ? state.failedAttempts : 0;
    const fields = { slot: slot.at.toISOString(), day: slot.day, failedAttempts };
    // A slot the worker simply slept through is a warning in the log. One that
    // failed until it was too late is an alert: something is broken and
    // nobody got the message. Either way, one line.
    if (failedAttempts > 0) {
      this.options.capture(
        new Error(`${key} abandoned after ${failedAttempts} attempts`),
        { job: key, ...fields },
        `${job.name}.abandoned`,
      );
    } else {
      this.options.log("warn", `${job.name}.abandoned`, fields);
    }
  }

  private async run(job: ScheduledJob, slot: Slot): Promise<void> {
    const key = jobKeyOf(job);
    const handler = this.options.handlers[job.name];
    const startedAt = this.now();
    const lateMs = startedAt.getTime() - slot.at.getTime();

    let result: unknown;
    try {
      result = await handler(slot, job);
    } catch (error) {
      await this.failed(job, slot, startedAt, error);
      return;
    }

    const finishedAt = this.now();
    this.states.set(key, afterSuccess(slot));
    this.options.log("info", `${job.name}.done`, {
      day: slot.day,
      ms: finishedAt.getTime() - startedAt.getTime(),
      // Worth seeing when a run was a catch-up or a retry; noise otherwise.
      ...(lateMs >= TICK_MS * 2 ? { lateMs } : {}),
      ...(job.fleetId ? { fleetId: job.fleetId } : {}),
      result,
    });
    try {
      await this.options.store.recordSuccess(key, slot.at, finishedAt);
    } catch (error) {
      this.options.log("warn", `${job.name}.unrecorded`, { error: errorName(error) });
    }
  }

  private async failed(job: ScheduledJob, slot: Slot, startedAt: Date, error: unknown) {
    const key = jobKeyOf(job);
    const failedAt = this.now();
    const next = afterFailure(this.states.get(key), slot, failedAt);
    this.states.set(key, next);

    const deadline = giveUpAt(job, slot);
    // Non-null by construction: `afterFailure` always schedules a retry.
    const retryAt = next.nextAttemptAt!;
    const fields = {
      day: slot.day,
      ms: failedAt.getTime() - startedAt.getTime(),
      attempt: next.failedAttempts,
      ...(retryAt.getTime() <= deadline.getTime()
        ? { retryAt: retryAt.toISOString() }
        : { giveUpAt: deadline.toISOString() }),
    };
    // One failure, one line. The first of a slot is reported — once per slot:
    // a retry every few minutes must not become an alert storm — and its line
    // carries what may leave the machine. The retries are logged, with what
    // the job said it delivered.
    if (next.failedAttempts === 1) {
      this.options.capture(error, { job: key, ...fields }, `${job.name}.failed`);
    } else {
      this.options.log("error", `${job.name}.failed`, {
        ...fields,
        error: errorName(error),
        ...outcomeOf(error),
      });
    }

    try {
      await this.options.store.recordFailure(key, {
        slotAt: slot.at,
        attempts: next.failedAttempts,
        nextAttemptAt: retryAt,
        failedAt,
        error: errorName(error),
      });
    } catch (storeError) {
      this.options.log("warn", `${job.name}.unrecorded`, { error: errorName(storeError) });
    }
  }
}
