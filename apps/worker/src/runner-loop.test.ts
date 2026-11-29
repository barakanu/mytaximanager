import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeLog } from "@mtm/platform/observability/testing";
import { JobRunner } from "./runner";
import { FakeStore, handlersFor, runnerHarness as harness, scheduled } from "./test-support";

/**
 * The minute loop around the runs: when it looks again, on which clock, what
 * a stop does to it, and what it survives.
 */

const reminder = scheduled("remind-missing-revenue");

afterEach(() => {
  vi.useRealTimers();
});

describe("the minute loop", () => {
  it("keeps the loop going when its sign of life throws", async () => {
    const recorder = fakeLog();
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": async () => undefined }),
      store: new FakeStore(),
      now: () => new Date("2026-09-14T18:00:00Z"),
      log: recorder.log,
      capture: recorder.capture,
      onTick: () => {
        throw new TypeError("EROFS: read-only file system");
      },
    });

    // Called from the timer, a throw here would end the only worker.
    const started = runner.tick();
    await Promise.all(started);
    expect(started).toHaveLength(1);
    expect(recorder.reported()).toEqual([
      expect.objectContaining({ event: "exception", fields: { phase: "tick", reported: true } }),
    ]);
  });

  it("starts nothing once stopped, and waits for what is running", async () => {
    let finish: () => void = () => undefined;
    const h = harness({
      handlers: {
        "remind-missing-revenue": () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      },
      now: "2026-09-14T18:00:00Z",
    });

    await expect(h.runner.drain(10)).resolves.toBe(true);
    void h.runner.tick();
    h.runner.stop();
    expect(h.runner.tick()).toEqual([]);

    await expect(h.runner.drain(10)).resolves.toBe(false);
    finish();
    await expect(h.runner.drain(1_000)).resolves.toBe(true);
  });

  it("looks again on every minute", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-14T17:59:30Z"));
    const handler = vi.fn(async () => undefined);
    const store = new FakeStore();
    // Saturday's is done, so nothing is due at start.
    store.states.set("remind-missing-revenue", {
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
    // The clock the timers move: the runner's `now` and its minute wait agree.
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": handler }),
      store,
      now: () => new Date(),
      log: () => undefined,
      capture: () => undefined,
    });

    await runner.start();
    expect(handler).not.toHaveBeenCalled();

    // The tick lands a second past 18:00 UTC — 19:00 in UTC+1.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(handler).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(handler).toHaveBeenCalledTimes(1);

    runner.stop();
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("aligns the minute on the clock it is given, not the machine's", async () => {
    // The machine's clock says midnight; the runner's says half a minute to
    // seven in UTC+1. The next look is half a minute away, on the
    // runner's clock: one clock for deciding and for waiting.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-14T00:00:00Z"));
    const offset = Date.parse("2026-09-14T17:59:30Z") - Date.now();
    const handler = vi.fn(async () => undefined);
    const store = new FakeStore();
    store.states.set("remind-missing-revenue", {
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": handler }),
      store,
      now: () => new Date(Date.now() + offset),
      log: () => undefined,
      capture: () => undefined,
    });

    await runner.start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(handler).toHaveBeenCalledTimes(1);
    runner.stop();
  });

  it("looks on the schedule it holds when what comes first throws", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-14T17:59:30Z"));
    const recorder = fakeLog();
    const handler = vi.fn(async () => undefined);
    const store = new FakeStore();
    store.states.set("remind-missing-revenue", {
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": handler }),
      store,
      now: () => new Date(),
      log: recorder.log,
      capture: recorder.capture,
      beforeTick: async () => {
        throw new TypeError("settings unreadable");
      },
    });

    await runner.start();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(handler).toHaveBeenCalledOnce();
    expect(recorder.reported()[0]).toMatchObject({ fields: { phase: "before-tick" } });
    runner.stop();
  });

  it("starts no loop when stopped while its state was loading", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-14T18:00:00Z"));
    let release: () => void = () => undefined;
    const store = new FakeStore();
    const loaded = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.load = async () => {
      await loaded;
      return new Map();
    };
    const handler = vi.fn(async () => undefined);
    const h = harness({
      store,
      handlers: { "remind-missing-revenue": handler },
      now: "2026-09-14T18:00:00Z",
    });

    const starting = h.runner.start();
    h.runner.stop();
    release();
    await starting;
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(handler).not.toHaveBeenCalled();
  });
});
