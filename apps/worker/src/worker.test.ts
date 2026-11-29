import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FLEET_SETTINGS,
  EXAMPLE_TERMS,
  type FleetSettings,
  rescheduleReminders,
  toBusinessDay,
} from "@mtm/domain";
import { fakeLog } from "@mtm/platform/observability/testing";
import type { JobHandler } from "./runner";
import { jobKeyOf, type JobName, type OperatingScheduleTerms } from "./schedule";
import { FakeStore, SCHEDULE, handlersFor } from "./test-support";
import { buildSchedule } from "./schedule";
import { createWorker, type LoadedSchedule, type WorkerOptions } from "./worker";

/**
 * The worker's boot and stop, with the world handed in: a lock, the terms,
 * a heartbeat and an exit that record what they were asked to do.
 */

const TERMS: OperatingScheduleTerms = { timeZone: "UTC" };
/** A Wednesday, half past noon: the hourly purge's 12:20 slot is due, nothing else is late. */
const NOON = new Date("2026-09-16T12:30:00Z");
const done: JobHandler = async () => undefined;

function deferred<T = void>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function scheduleFor(
  terms: OperatingScheduleTerms,
  settings: FleetSettings = DEFAULT_FLEET_SETTINGS,
): LoadedSchedule {
  return { terms, schedule: buildSchedule(terms, settings) };
}

/** A store in which every job but `due` has already done its latest slot. */
function onlyDue(due: JobName): FakeStore {
  const store = new FakeStore();
  for (const job of SCHEDULE) {
    if (job.name === due) continue;
    store.states.set(jobKeyOf(job), {
      lastSucceededSlotAt: new Date(8.64e15),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
  }
  return store;
}

function harness(overrides: Partial<WorkerOptions> = {}) {
  const recorder = fakeLog();
  /** What was done to the outside world, in order. */
  const world: string[] = [];
  let onLost: ((reason: Error) => void) | undefined;
  const lock = {
    release: vi.fn(async () => {
      world.push("release");
    }),
  };
  const options: WorkerOptions = {
    prepare: vi.fn(async () => {
      world.push("prepare");
    }),
    acquire: vi.fn(async (lost) => {
      world.push("acquire");
      onLost = lost;
      return lock;
    }),
    loadSchedule: vi.fn(async () => scheduleFor(TERMS)),
    store: new FakeStore(),
    handlers: handlersFor({}, done),
    liveness: {
      beat: vi.fn(async (failing?: readonly string[]) => {
        world.push(`beat ${failing?.join(",") ?? ""}`.trim());
      }),
    },
    close: vi.fn(async () => {
      world.push("close");
    }),
    exit: vi.fn((code: number) => {
      world.push(`exit ${code}`);
    }),
    log: recorder.log,
    capture: recorder.capture,
    sleep: vi.fn(async () => undefined),
    now: () => NOON,
    timing: {
      bootAttempts: 3,
      bootRetryMs: 5_000,
      standbyPollMs: 15_000,
      standbyReminderMs: 600_000,
      shutdownGraceMs: 8_000,
    },
    ...overrides,
  };
  const worker = createWorker(options);
  return {
    worker,
    options,
    world,
    lock,
    lines: recorder.lines,
    named: recorder.named,
    reported: recorder.reported,
    loseLock: (reason: Error) => onLost?.(reason),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("starting", () => {
  it("checks, takes the lock, reads the terms, then runs the schedule and says so", async () => {
    const h = harness();
    await h.worker.start();

    expect(h.world.slice(0, 2)).toEqual(["prepare", "acquire"]);
    expect(h.named("worker.started")).toEqual([
      {
        level: "info",
        event: "worker.started",
        fields: {
          timezone: "UTC",
          businessDay: "2026-09-16",
          jobs: 8,
        },
      },
    ]);
    // The first tick is a heartbeat, naming no failing job.
    expect(h.world).toContain("beat");
    await h.worker.stop("SIGTERM");
  });

  it("names the day under way in the fleet's zone, on the clock it is given", async () => {
    // Half past eleven at night in UTC is already Thursday an hour east.
    const east = EXAMPLE_TERMS.pegged.timeZone;
    const h = harness({
      now: () => new Date("2026-09-16T23:30:00Z"),
      loadSchedule: vi.fn(async () => scheduleFor({ ...TERMS, timeZone: east })),
    });
    await h.worker.start();

    expect(h.named("worker.started")[0]!.fields).toMatchObject({
      timezone: east,
      businessDay: "2026-09-17",
    });
    await h.worker.stop("SIGTERM");
  });

  it("runs the schedule on the clock it is given", async () => {
    const ran = vi.fn(async () => undefined);
    const h = harness({
      store: onlyDue("purge-object-deletions"),
      handlers: handlersFor({ "purge-object-deletions": ran }, done),
    });
    await h.worker.start();
    await vi.waitFor(() => expect(ran).toHaveBeenCalledOnce());

    // The slot it ran for is the one before the given time, not the machine's.
    expect(ran).toHaveBeenCalledWith(
      { at: new Date("2026-09-16T12:20:00Z"), day: "2026-09-16" },
      expect.objectContaining({ name: "purge-object-deletions" }),
    );
    await h.worker.stop("SIGTERM");
  });

  it("waits out a database that is not ready, then starts", async () => {
    const loadSchedule = vi
      .fn<() => Promise<LoadedSchedule>>()
      .mockRejectedValueOnce(new TypeError("connect ECONNREFUSED"))
      .mockRejectedValueOnce(new TypeError("connect ECONNREFUSED"))
      .mockResolvedValue(scheduleFor(TERMS));
    const h = harness({ loadSchedule });
    await h.worker.start();

    expect(h.named("worker.boot.retry").map((line) => line.fields)).toEqual([
      { attempt: 1, of: 3, error: "TypeError" },
      { attempt: 2, of: 3, error: "TypeError" },
    ]);
    expect(h.options.sleep).toHaveBeenCalledTimes(2);
    expect(h.options.sleep).toHaveBeenCalledWith(5_000);
    expect(h.named("worker.started")).toHaveLength(1);
    await h.worker.stop("SIGTERM");
  });

  it("gives up after the last attempt: one reported line, a failed-boot ping, a non-zero exit", async () => {
    const refusal = new TypeError("connect ECONNREFUSED");
    const h = harness({ loadSchedule: vi.fn(async () => Promise.reject(refusal)) });
    await h.worker.start();

    expect(h.named("worker.boot.retry")).toHaveLength(3);
    // No pause after the last attempt: there is nothing left to wait for.
    expect(h.options.sleep).toHaveBeenCalledTimes(2);
    expect(h.reported()).toEqual([
      {
        level: "error",
        event: "worker.failed",
        fields: { phase: "boot", reported: true },
        thrown: refusal,
      },
    ]);
    expect(h.world.slice(-4)).toEqual(["beat worker-boot", "release", "close", "exit 1"]);
    expect(h.named("worker.started")).toEqual([]);
  });

  it("names a boot that failed on something other than an error", async () => {
    const h = harness({ loadSchedule: vi.fn(async () => Promise.reject("ECONNREFUSED")) });
    await h.worker.start();

    expect(h.named("worker.boot.retry")[0]!.fields).toMatchObject({ error: "Unknown" });
    expect(h.reported()[0]!.thrown).toEqual(new Error("worker_boot_failed"));
  });

  it("fails the boot before anything connects when a check refuses", async () => {
    const refusal = new Error("DATABASE_ADMIN_URL is set in a process that must not hold it");
    const h = harness({
      prepare: vi.fn(async () => {
        throw refusal;
      }),
    });
    await h.worker.start();

    expect(h.options.acquire).not.toHaveBeenCalled();
    expect(h.reported()[0]).toMatchObject({ event: "worker.failed", thrown: refusal });
    expect(h.world).toEqual(["beat worker-boot", "close", "exit 1"]);
  });
});

describe("waiting as a standby", () => {
  it("beats while it waits, and a stop ends the wait without starting anything", async () => {
    const h = harness({
      acquire: vi.fn(async () => null),
      sleep: vi.fn(async () => {
        await h.worker.stop("SIGTERM");
      }),
    });
    await h.worker.start();

    expect(h.named("worker.standby")).toHaveLength(1);
    expect(h.options.loadSchedule).not.toHaveBeenCalled();
    expect(h.world).toEqual(["prepare", "beat", "close", "exit 0"]);
  });
});

describe("stopping", () => {
  it("lets a running job finish, then hands the lock back before closing the pool", async () => {
    const job = deferred();
    // Hourly with an hour's lateness: always due when its slot is not done.
    const h = harness({
      store: onlyDue("purge-object-deletions"),
      handlers: handlersFor({ "purge-object-deletions": () => job.promise }),
    });
    await h.worker.start();

    const stopped = h.worker.stop("SIGTERM");
    expect(h.named("worker.stopping")[0]!.fields).toEqual({ reason: "SIGTERM", running: 1 });
    expect(h.options.exit).not.toHaveBeenCalled();

    job.resolve();
    await stopped;
    expect(h.world.slice(-3)).toEqual(["release", "close", "exit 0"]);
    expect(h.named("worker.stopping.abandoned")).toEqual([]);
    expect(h.named("worker.stopped")[0]!.fields).toEqual({ reason: "SIGTERM" });
  });

  it("does not wait for ever: a job past the grace is left, and the lock still goes back", async () => {
    const h = harness({
      store: onlyDue("purge-object-deletions"),
      handlers: handlersFor({ "purge-object-deletions": () => new Promise(() => undefined) }),
      timing: {
        bootAttempts: 3,
        bootRetryMs: 5_000,
        standbyPollMs: 15_000,
        standbyReminderMs: 600_000,
        shutdownGraceMs: 10,
      },
    });
    await h.worker.start();
    await h.worker.stop("SIGTERM");

    expect(h.named("worker.stopping.abandoned")[0]!.fields).toEqual({ running: 1 });
    expect(h.world.slice(-3)).toEqual(["release", "close", "exit 0"]);
  });

  it("stops once, whoever asks again", async () => {
    const h = harness();
    await h.worker.start();
    await Promise.all([h.worker.stop("SIGTERM"), h.worker.stop("SIGINT")]);

    expect(h.options.exit).toHaveBeenCalledOnce();
    expect(h.named("worker.stopped")).toHaveLength(1);
  });

  it("still exits when the lock and the pool are already gone", async () => {
    const h = harness({ close: vi.fn(async () => Promise.reject(new Error("pool ended"))) });
    h.lock.release.mockRejectedValueOnce(new Error("connection terminated"));
    await h.worker.start();
    await h.worker.stop("SIGTERM");

    expect(h.options.exit).toHaveBeenCalledWith(0);
  });

  it("starts nothing when the stop came while the terms were loading", async () => {
    const loaded = deferred<LoadedSchedule>();
    const h = harness({ loadSchedule: vi.fn(() => loaded.promise) });
    const starting = h.worker.start();
    await vi.waitFor(() => expect(h.options.loadSchedule).toHaveBeenCalled());

    await h.worker.stop("SIGTERM");
    loaded.resolve(scheduleFor(TERMS));
    await starting;

    expect(h.named("worker.started")).toEqual([]);
    expect(h.world.slice(-3)).toEqual(["release", "close", "exit 0"]);
  });

  it("does not report a boot the stop cut short as a failure", async () => {
    const loaded = deferred<LoadedSchedule>();
    const h = harness({ loadSchedule: vi.fn(() => loaded.promise) });
    const starting = h.worker.start();
    await vi.waitFor(() => expect(h.options.loadSchedule).toHaveBeenCalled());

    await h.worker.stop("SIGTERM");
    // The pool closed under the read, as it does in a real stop.
    loaded.reject(new Error("Cannot use a pool after calling end on the pool"));
    await starting;

    expect(h.reported()).toEqual([]);
    expect(h.options.exit).toHaveBeenCalledOnce();
  });
});

describe("losing the lock", () => {
  it("is reported once, stops scheduling, and exits non-zero so the restart contends again", async () => {
    const h = harness();
    await h.worker.start();
    const reason = new Error("terminating connection due to idle-session timeout");

    h.loseLock(reason);
    await vi.waitFor(() => expect(h.options.exit).toHaveBeenCalled());

    expect(h.reported()).toEqual([
      {
        level: "error",
        event: "worker.lock.lost",
        fields: { phase: "lock", reported: true },
        thrown: reason,
      },
    ]);
    expect(h.named("worker.stopping")[0]!.fields).toMatchObject({ reason: "lock-lost" });
    expect(h.world.at(-1)).toBe("exit 1");
  });
});

describe("a new day", () => {
  /** Wednesday 16 September, a minute and a half before midnight in UTC, the terms' zone. */
  const BEFORE_MIDNIGHT = new Date("2026-09-16T23:58:30Z");

  it("reads the schedule again at its first look of the day, and not before", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_MIDNIGHT);
    const loadSchedule = vi.fn(async () => scheduleFor(TERMS));
    const h = harness({ now: () => new Date(), loadSchedule, store: onlyDue("weekly-digest") });
    await h.worker.start();
    expect(loadSchedule).toHaveBeenCalledTimes(1);

    // 23:59:31, still Wednesday.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(loadSchedule).toHaveBeenCalledTimes(1);
    // 00:00:01 on Thursday: the first look of the day reads them again.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(loadSchedule).toHaveBeenCalledTimes(2);
    expect(h.named("worker.schedule.read").map((line) => line.fields)).toEqual([
      { timezone: "UTC", businessDay: "2026-09-17", jobs: expect.any(Number) },
    ]);
    // And then not again that day.
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(loadSchedule).toHaveBeenCalledTimes(2);
    await h.worker.stop("SIGTERM");
  });

  it("sends at an hour changed yesterday from the day it applies, once", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_MIDNIGHT);
    // Moved from 19:00 to 20:30 on Wednesday: dated from Thursday.
    const moved: FleetSettings = {
      ...DEFAULT_FLEET_SETTINGS,
      ...rescheduleReminders(
        DEFAULT_FLEET_SETTINGS,
        { missingRevenue: 20 * 60 + 30, overdueDebts: 19 * 60 + 15, fleetAttention: 7 * 60 + 30 },
        toBusinessDay("2026-09-16"),
      ),
    };
    const loadSchedule = vi
      .fn<() => Promise<LoadedSchedule>>()
      // The worker read the settings before the change…
      .mockResolvedValueOnce(scheduleFor(TERMS, DEFAULT_FLEET_SETTINGS))
      // …and reads them again when Thursday starts.
      .mockResolvedValue(scheduleFor(TERMS, moved));
    const store = onlyDue("remind-missing-revenue");
    const reminder = SCHEDULE.find((job) => job.name === "remind-missing-revenue")!;
    store.states.set(jobKeyOf(reminder), {
      lastSucceededSlotAt: new Date("2026-09-16T19:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
    const sent = vi.fn(async () => undefined);
    const h = harness({
      now: () => new Date(),
      loadSchedule,
      store,
      handlers: handlersFor({ "remind-missing-revenue": sent }, done),
    });
    await h.worker.start();

    // Thursday 19:01: the old hour has passed, and nothing was sent.
    await vi.advanceTimersByTimeAsync(Date.parse("2026-09-17T19:01:00Z") - Date.now());
    expect(sent).not.toHaveBeenCalled();
    // Thursday 20:31: sent once, for Thursday, at the new hour.
    await vi.advanceTimersByTimeAsync(90 * 60_000);
    expect(sent).toHaveBeenCalledOnce();
    expect(sent).toHaveBeenCalledWith(
      { at: new Date("2026-09-17T20:30:00Z"), day: "2026-09-17" },
      expect.objectContaining({ name: "remind-missing-revenue" }),
    );
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(sent).toHaveBeenCalledOnce();
    await h.worker.stop("SIGTERM");
  });

  it("keeps yesterday's schedule when the read fails, and tries again the next minute", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_MIDNIGHT);
    const loadSchedule = vi
      .fn<() => Promise<LoadedSchedule>>()
      .mockResolvedValueOnce(scheduleFor(TERMS))
      .mockRejectedValueOnce(new TypeError("connect ECONNREFUSED"))
      .mockResolvedValue(scheduleFor(TERMS));
    const h = harness({ now: () => new Date(), loadSchedule, store: onlyDue("weekly-digest") });
    await h.worker.start();

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(h.named("worker.schedule.stale").map((line) => line.fields)).toEqual([
      { error: "TypeError" },
    ]);
    expect(h.named("worker.schedule.read")).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.named("worker.schedule.read")).toHaveLength(1);
    await h.worker.stop("SIGTERM");
  });
});
