import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGACY_FLEET_ID, toBusinessDay } from "@mtm/domain";
import { jobKeyOf } from "./schedule";
import { DeliveryIncompleteError } from "@mtm/services/job-outcome";
import { JobRunner, type JobRunnerOptions } from "./runner";
import type { Slot } from "./schedule";
import { FakeStore, handlersFor, runnerHarness as harness, scheduled } from "./test-support";

/**
 * What a run does and what it leaves behind: the slot it runs for, the success
 * or failure it records, the line it writes, the alert it raises once. The
 * minute loop around it is `runner-loop.test.ts`.
 */

const reminder = scheduled("remind-missing-revenue");
const digest = scheduled("weekly-digest");

/** What the reminder throws when it reached one manager and not the other. */
function deliveryIncomplete(day: string): DeliveryIncompleteError {
  return new DeliveryIncompleteError({
    job: `fleet:${LEGACY_FLEET_ID}:remind-missing-revenue`,
    day: toBusinessDay(day),
    recipients: 1,
    details: { delivery: "partial", failed: 1 },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("JobRunner", () => {
  it("will not compile a schedule with a job nothing handles", () => {
    // Checked by the compiler, not at start: every name the schedule can hold
    // needs a handler, so a job added to `JobName` without one is a type error.
    // @ts-expect-error — six of the seven jobs have no handler.
    const handlers: JobRunnerOptions["handlers"] = {
      "remind-missing-revenue": async () => undefined,
    };
    expect(Object.keys(handlers)).toEqual(["remind-missing-revenue"]);
  });

  it("runs a due slot with its day and records the slot as done", async () => {
    const seen: Slot[] = [];
    const h = harness({
      handlers: { "remind-missing-revenue": async (slot) => void seen.push(slot) },
      now: "2026-09-14T18:00:05Z",
    });

    await Promise.all(h.runner.tick());

    expect(seen).toEqual([{ at: new Date("2026-09-14T18:00:00Z"), day: "2026-09-14" }]);
    expect(h.store.successes).toEqual([
      {
        job: `fleet:${LEGACY_FLEET_ID}:remind-missing-revenue`,
        slotAt: new Date("2026-09-14T18:00:00Z"),
        finishedAt: new Date("2026-09-14T18:00:05Z"),
      },
    ]);
    expect(h.named("remind-missing-revenue.done")).toHaveLength(1);
    // A run that went as planned is not news.
    expect(h.named("remind-missing-revenue.done")[0]!.level).toBe("info");
    // On time: no lateness to report.
    expect(h.named("remind-missing-revenue.done")[0]!.fields).not.toHaveProperty("lateMs");

    // Done is done: the next tick that evening starts nothing.
    h.at("2026-09-14T21:00:00Z");
    expect(h.runner.tick()).toEqual([]);
  });

  it("catches up at start from the stored state, and says how late it was", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-15T00:00:00Z"));
    const store = new FakeStore();
    store.states.set("remind-missing-revenue", {
      lastSucceededSlotAt: new Date("2026-09-12T18:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
    const days: string[] = [];
    const h = harness({
      store,
      handlers: { "remind-missing-revenue": async (slot) => void days.push(slot.day) },
      now: "2026-09-15T00:00:00Z",
    });

    await h.runner.start();
    await vi.waitFor(() => expect(h.store.successes).toHaveLength(1));

    expect(days).toEqual(["2026-09-14"]);
    expect(h.named("remind-missing-revenue.done")[0]!.fields).toMatchObject({
      lateMs: 6 * 3600_000,
    });
    h.runner.stop();
  });

  it("retries a failure with backoff, alerts once, and clears it on success", async () => {
    let attempts = 0;
    const h = harness({
      handlers: {
        "remind-missing-revenue": async (slot) => {
          attempts += 1;
          if (attempts <= 2) throw deliveryIncomplete(slot.day);
          return { recipients: 1 };
        },
      },
      now: "2026-09-14T18:00:00Z",
    });

    await Promise.all(h.runner.tick());
    expect(h.store.failures).toEqual([
      {
        job: `fleet:${LEGACY_FLEET_ID}:remind-missing-revenue`,
        failure: {
          slotAt: new Date("2026-09-14T18:00:00Z"),
          attempts: 1,
          nextAttemptAt: new Date("2026-09-14T18:01:00Z"),
          failedAt: new Date("2026-09-14T18:00:00Z"),
          error: "DeliveryIncompleteError",
        },
      },
    ]);
    // One failure, one line — at error level, where it can be told apart from
    // a successful boot — and that line is the report: no second one beside it.
    expect(h.lines).toHaveLength(1);
    expect(h.named("remind-missing-revenue.failed")).toEqual([
      {
        level: "error",
        event: "remind-missing-revenue.failed",
        fields: {
          job: `fleet:${LEGACY_FLEET_ID}:remind-missing-revenue`,
          day: "2026-09-14",
          ms: 0,
          attempt: 1,
          retryAt: "2026-09-14T18:01:00.000Z",
          reported: true,
        },
        thrown: expect.any(DeliveryIncompleteError),
      },
    ]);

    // Not before the retry is due.
    h.at("2026-09-14T18:00:30Z");
    expect(h.runner.tick()).toEqual([]);

    h.at("2026-09-14T18:01:00Z");
    await Promise.all(h.runner.tick());
    expect(h.store.failures[1]!.failure).toMatchObject({
      attempts: 2,
      nextAttemptAt: new Date("2026-09-14T18:03:00Z"),
    });
    // The second failure of the same slot is logged, not alerted, with what
    // the job said it delivered.
    expect(h.reported()).toHaveLength(1);
    expect(h.named("remind-missing-revenue.failed")[1]).toMatchObject({
      level: "error",
      fields: {
        attempt: 2,
        error: "DeliveryIncompleteError",
        outcome: { details: { delivery: "partial" } },
        retryAt: "2026-09-14T18:03:00.000Z",
      },
    });
    expect(h.named("remind-missing-revenue.failed")[1]!.fields).not.toHaveProperty("reported");

    h.at("2026-09-14T18:03:00Z");
    await Promise.all(h.runner.tick());
    expect(attempts).toBe(3);
    expect(h.store.successes).toHaveLength(1);
    expect(h.runner.stateOf(jobKeyOf(reminder))).toEqual({
      lastSucceededSlotAt: new Date("2026-09-14T18:00:00Z"),
      failedSlotAt: null,
      failedAttempts: 0,
      nextAttemptAt: null,
    });
  });

  it("names the failing jobs until they succeed, and signs every tick", async () => {
    let fail = true;
    let ticks = 0;
    const runner = new JobRunner({
      jobs: [reminder, digest],
      handlers: handlersFor({
        "remind-missing-revenue": async (slot) => {
          if (fail) throw deliveryIncomplete(slot.day);
        },
        "weekly-digest": async () => undefined,
      }),
      store: new FakeStore(),
      now: () => new Date("2026-09-14T18:00:00Z"),
      log: () => undefined,
      capture: () => undefined,
      onTick: () => {
        ticks += 1;
      },
    });
    expect(runner.failingJobs()).toEqual([]);

    await Promise.all(runner.tick());
    expect(runner.failingJobs()).toEqual([jobKeyOf(reminder)]);
    expect(ticks).toBe(1);

    fail = false;
    runner.stop();
    expect(runner.tick()).toEqual([]);
    expect(ticks).toBe(1);
  });

  it("says when a retry would fall past the point of giving up", async () => {
    const h = harness({
      handlers: {
        "remind-missing-revenue": async () => {
          throw new TypeError("smtp down");
        },
      },
      // 08:59:30 local the next morning: thirty seconds of lateness left.
      now: "2026-09-15T07:59:30Z",
    });

    await Promise.all(h.runner.tick());
    expect(h.named("remind-missing-revenue.failed")[0]).toMatchObject({
      fields: { giveUpAt: "2026-09-15T08:00:00.000Z" },
      thrown: expect.any(TypeError),
    });
    expect(h.named("remind-missing-revenue.failed")[0]!.fields).not.toHaveProperty("retryAt");
  });

  it("logs a retry of any other failure by its class alone, whatever fields it carries", async () => {
    const h = harness({
      handlers: {
        "remind-missing-revenue": async () => {
          // An `outcome` on an error the services did not throw as a delivery
          // failure is not one: only the class says what was delivered.
          throw Object.assign(new TypeError("smtp down"), { outcome: { recipients: 9 } });
        },
      },
      now: "2026-09-14T18:00:00Z",
    });

    await Promise.all(h.runner.tick());
    h.at("2026-09-14T18:01:00Z");
    await Promise.all(h.runner.tick());
    expect(h.named("remind-missing-revenue.failed")[1]!.fields).toEqual({
      day: "2026-09-14",
      ms: 0,
      attempt: 2,
      retryAt: "2026-09-14T18:03:00.000Z",
      error: "TypeError",
    });
  });

  it("abandons a slot once too late, and alerts only if it had been failing", async () => {
    const store = new FakeStore();
    store.states.set(jobKeyOf(digest), {
      lastSucceededSlotAt: new Date("2026-09-07T07:00:00Z"),
      failedSlotAt: new Date("2026-09-14T07:00:00Z"),
      failedAttempts: 40,
      nextAttemptAt: new Date("2026-09-17T07:20:00Z"),
    });
    const handler = vi.fn(async () => undefined);
    const h = harness({
      store,
      jobs: [reminder, digest],
      handlers: { "remind-missing-revenue": handler, "weekly-digest": handler },
      // Thursday 09:00 local: the digest is past its lateness; Wednesday
      // evening's reminder is too, and was simply missed.
      now: "2026-09-17T08:30:00Z",
    });
    await h.runner.start();

    expect(handler).not.toHaveBeenCalled();
    // Failing until too late: an alert, in one line.
    expect(h.named("weekly-digest.abandoned")).toEqual([
      {
        level: "error",
        event: "weekly-digest.abandoned",
        fields: {
          job: `fleet:${LEGACY_FLEET_ID}:weekly-digest`,
          slot: "2026-09-14T07:00:00.000Z",
          day: "2026-09-14",
          failedAttempts: 40,
          reported: true,
        },
        thrown: expect.any(Error),
      },
    ]);
    // Slept through: a warning, and nobody is paged.
    expect(h.named("remind-missing-revenue.abandoned")).toEqual([
      {
        level: "warn",
        event: "remind-missing-revenue.abandoned",
        fields: { slot: "2026-09-16T18:00:00.000Z", day: "2026-09-16", failedAttempts: 0 },
      },
    ]);
    expect(h.reported()).toHaveLength(1);

    // Said once per slot, not once a minute.
    void h.runner.tick();
    h.runner.stop();
    expect(h.named("weekly-digest.abandoned")).toHaveLength(1);
  });

  it("never starts a job that is still running", async () => {
    let finish: () => void = () => undefined;
    const handler = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const h = harness({
      handlers: { "remind-missing-revenue": handler },
      now: "2026-09-14T18:00:00Z",
    });

    const [first] = h.runner.tick();
    expect(h.runner.running).toBe(1);
    h.at("2026-09-14T18:01:00Z");
    expect(h.runner.tick()).toEqual([]);

    finish();
    await first;
    expect(handler).toHaveBeenCalledTimes(1);
    expect(h.runner.running).toBe(0);
  });

  it("does not run twice when the store refuses to record the outcome", async () => {
    const store = new FakeStore();
    store.refuseWrites = true;
    const handler = vi.fn(async () => undefined);
    const h = harness({
      store,
      handlers: { "remind-missing-revenue": handler },
      now: "2026-09-14T18:00:00Z",
    });

    await Promise.all(h.runner.tick());
    h.at("2026-09-14T18:05:00Z");
    expect(h.runner.tick()).toEqual([]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(h.named("remind-missing-revenue.unrecorded")).toHaveLength(1);

    const failing = harness({
      store,
      handlers: {
        "remind-missing-revenue": async () => {
          throw new Error("boom");
        },
      },
      now: "2026-09-14T18:00:00Z",
    });
    await Promise.all(failing.runner.tick());
    expect(failing.named("remind-missing-revenue.unrecorded")).toHaveLength(1);
    // Still backing off, from memory.
    failing.at("2026-09-14T18:00:30Z");
    expect(failing.runner.tick()).toEqual([]);
  });

  it("keeps going when reporting a run throws, instead of rejecting unhandled", async () => {
    const captured: unknown[] = [];
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": async () => ({ sent: 1 }) }),
      store: new FakeStore(),
      now: () => new Date("2026-09-14T18:00:00Z"),
      log: (_level, event) => {
        if (event.endsWith(".done")) throw new TypeError("Do not know how to serialize a BigInt");
      },
      capture: (error) => captured.push(error),
    });

    await Promise.all(runner.tick());

    expect(captured).toEqual([expect.any(TypeError)]);
    expect(runner.running).toBe(0);
    expect(runner.stateOf(jobKeyOf(reminder))?.lastSucceededSlotAt).toEqual(
      new Date("2026-09-14T18:00:00Z"),
    );
  });

  it("survives a capture that throws too", async () => {
    const runner = new JobRunner({
      jobs: [reminder],
      handlers: handlersFor({ "remind-missing-revenue": async () => undefined }),
      store: new FakeStore(),
      now: () => new Date("2026-09-14T18:00:00Z"),
      log: () => {
        throw new TypeError("log down");
      },
      capture: () => {
        throw new TypeError("capture down");
      },
    });

    await expect(Promise.all(runner.tick())).resolves.toEqual([undefined]);
    expect(runner.running).toBe(0);
  });
});
