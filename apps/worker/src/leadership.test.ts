import { describe, expect, it, vi } from "vitest";
import { fakeLog } from "@mtm/platform/observability/testing";
import { acquireLeadership, type Leadership } from "./leadership";

function lock(): Leadership & { released: boolean } {
  const held = {
    released: false,
    async release() {
      held.released = true;
    },
  };
  return held;
}

function harness(answers: (() => Promise<Leadership | null>)[], stopAfterSleeps = Infinity) {
  const clock = { now: 0 };
  const recorder = fakeLog();
  const sleeps: number[] = [];
  let calls = 0;
  const options = {
    acquire: vi.fn(() => {
      const answer = answers[Math.min(calls, answers.length - 1)]!;
      calls += 1;
      return answer();
    }),
    log: recorder.log,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock.now += ms;
    },
    shouldStop: () => sleeps.length >= stopAfterSleeps,
    standbyPollMs: 15_000,
    unreachableRetryMs: 5_000,
    standbyReminderMs: 60_000,
    now: () => clock.now,
  };
  return { options, lines: recorder.lines, sleeps };
}

describe("acquireLeadership", () => {
  it("takes a free lock at once", async () => {
    const held = lock();
    const h = harness([async () => held]);
    await expect(acquireLeadership(h.options)).resolves.toBe(held);
    expect(h.lines).toEqual([{ level: "info", event: "worker.lock.acquired", fields: {} }]);
    expect(h.sleeps).toEqual([]);
  });

  it("waits as a standby while another worker holds it, then takes over", async () => {
    const held = lock();
    const taken = async () => null;
    // Six polls of fifteen seconds: a reminder at the one-minute mark.
    const h = harness([taken, taken, taken, taken, taken, taken, async () => held]);

    await expect(acquireLeadership(h.options)).resolves.toBe(held);

    expect(h.sleeps).toEqual(Array(6).fill(15_000));
    expect(h.lines.map((line) => line.event)).toEqual([
      "worker.standby",
      "worker.standby",
      "worker.lock.acquired",
    ]);
    expect(h.lines[1]!.fields).toEqual({ waitedMs: 60_000 });
    expect(h.lines[2]!.fields).toEqual({ waitedMs: 90_000 });
  });

  it("keeps asking while the database cannot be reached", async () => {
    const held = lock();
    const h = harness([
      async () => {
        throw new TypeError("ECONNREFUSED");
      },
      async () => held,
    ]);

    await expect(acquireLeadership(h.options)).resolves.toBe(held);
    expect(h.sleeps).toEqual([5_000]);
    expect(h.lines[0]).toEqual({
      // A database that cannot be reached is a retry, not yet a fault: warn.
      level: "warn",
      event: "worker.lock.unreachable",
      fields: { error: "TypeError" },
    });
  });

  it("gives up waiting when asked to stop", async () => {
    const h = harness([async () => null], 2);
    await expect(acquireLeadership(h.options)).resolves.toBeNull();
    expect(h.options.acquire).toHaveBeenCalledTimes(2);
  });

  it("hands back a lock that arrives after a stop was requested", async () => {
    const held = lock();
    let stopping = false;
    const h = harness([
      async () => {
        stopping = true;
        return held;
      },
    ]);
    await expect(
      acquireLeadership({ ...h.options, shouldStop: () => stopping }),
    ).resolves.toBeNull();
    expect(held.released).toBe(true);
  });

  it("does not fail a stop because handing the lock back failed", async () => {
    let stopping = false;
    const h = harness([
      async () => {
        stopping = true;
        return {
          release: () => Promise.reject(new Error("connection already gone")),
        };
      },
    ]);
    await expect(
      acquireLeadership({ ...h.options, shouldStop: () => stopping }),
    ).resolves.toBeNull();
  });
});
