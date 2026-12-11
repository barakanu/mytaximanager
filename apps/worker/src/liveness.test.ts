import { describe, expect, it } from "vitest";
import { fakeLog } from "@mtm/platform/observability/testing";
import {
  HEARTBEAT_MAX_AGE_MS,
  Liveness,
  heartbeatIsFresh,
  pingTarget,
  type LivenessOptions,
} from "./liveness";

function harness(overrides: Partial<LivenessOptions> = {}) {
  const clock = { now: Date.parse("2026-09-14T18:00:00Z") };
  const writes: { path: string; contents: string }[] = [];
  const pings: { url: string; body: string }[] = [];
  const recorder = fakeLog();
  const liveness = new Liveness({
    heartbeatFile: "/tmp/mtm-worker.heartbeat",
    pingUrl: "https://hc.example.com/ping/abc/",
    pingEveryMs: 5 * 60_000,
    now: () => clock.now,
    writeFile: async (path, contents) => void writes.push({ path, contents }),
    ping: async (url, body) => {
      pings.push({ url, body });
      return true;
    },
    log: recorder.log,
    ...overrides,
  });
  const advance = (ms: number) => {
    clock.now += ms;
  };
  return { liveness, writes, pings, lines: recorder.lines, advance };
}

describe("heartbeat freshness", () => {
  it("is fresh up to three minutes, stale after", () => {
    const now = 1_000_000_000;
    expect(heartbeatIsFresh(now - HEARTBEAT_MAX_AGE_MS, now)).toBe(true);
    expect(heartbeatIsFresh(now - HEARTBEAT_MAX_AGE_MS - 1, now)).toBe(false);
    expect(heartbeatIsFresh(now - 10, now, 5)).toBe(false);
  });

  it("pings the URL for a success and /fail for a failure", () => {
    expect(pingTarget("https://hc.example.com/x/", false)).toBe("https://hc.example.com/x");
    expect(pingTarget("https://hc.example.com/x", true)).toBe("https://hc.example.com/x/fail");
  });
});

describe("Liveness", () => {
  it("touches the heartbeat on every beat, and pings at most every interval", async () => {
    const h = harness();
    await h.liveness.beat();
    h.advance(60_000);
    await h.liveness.beat();

    expect(h.writes).toEqual([
      { path: "/tmp/mtm-worker.heartbeat", contents: "2026-09-14T18:00:00.000Z" },
      { path: "/tmp/mtm-worker.heartbeat", contents: "2026-09-14T18:01:00.000Z" },
    ]);
    expect(h.pings).toEqual([{ url: "https://hc.example.com/ping/abc", body: "ok" }]);

    h.advance(5 * 60_000);
    await h.liveness.beat();
    expect(h.pings).toHaveLength(2);
  });

  it("says /fail at once when a job starts failing, and recovers at once", async () => {
    const h = harness();
    await h.liveness.beat();
    h.advance(60_000);
    await h.liveness.beat(["weekly-digest"]);
    h.advance(60_000);
    await h.liveness.beat(["weekly-digest"]);
    h.advance(60_000);
    await h.liveness.beat();

    expect(h.pings).toEqual([
      { url: "https://hc.example.com/ping/abc", body: "ok" },
      { url: "https://hc.example.com/ping/abc/fail", body: "failing: weekly-digest" },
      { url: "https://hc.example.com/ping/abc", body: "ok" },
    ]);
  });

  it("retries a ping that did not arrive on the next beat, and never throws", async () => {
    let answer: "refuse" | "throw" | "ok" = "refuse";
    const h = harness({
      ping: async () => {
        if (answer === "throw") throw new TypeError("fetch failed");
        return answer === "ok";
      },
    });
    await h.liveness.beat();
    answer = "throw";
    await h.liveness.beat();
    answer = "ok";
    await h.liveness.beat();
    await h.liveness.beat();

    expect(h.lines.map((line) => line.event)).toEqual([
      "worker.healthcheck.ping_failed",
      "worker.healthcheck.ping_failed",
    ]);
  });

  it("logs an unwritable heartbeat once, and again only after it recovered", async () => {
    let broken = true;
    const h = harness({
      pingUrl: undefined,
      writeFile: async () => {
        if (broken) throw new Error("EROFS");
      },
    });
    await h.liveness.beat();
    await h.liveness.beat();
    broken = false;
    await h.liveness.beat();
    broken = true;
    await h.liveness.beat();

    expect(h.lines).toEqual([
      { level: "warn", event: "worker.heartbeat.unwritable", fields: { error: "Error" } },
      { level: "warn", event: "worker.heartbeat.unwritable", fields: { error: "Error" } },
    ]);
    expect(h.pings).toEqual([]);
  });

  it("does nothing at all when neither is configured", async () => {
    const h = harness({
      heartbeatFile: undefined,
      pingUrl: undefined,
      writeFile: async () => {
        throw "not an error";
      },
    });
    await h.liveness.beat(["weekly-digest"]);
    expect(h.writes).toEqual([]);
    expect(h.lines).toEqual([]);
  });

  it("names a thrown non-error the way the rest of the repository does", async () => {
    const h = harness({
      pingUrl: undefined,
      writeFile: async () => {
        throw "not an error";
      },
    });
    await h.liveness.beat();
    expect(h.lines).toEqual([
      { level: "warn", event: "worker.heartbeat.unwritable", fields: { error: "Unknown" } },
    ]);
  });
});
