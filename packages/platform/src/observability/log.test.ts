import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "./log";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Spies on all three streams at once, so a line written to the wrong one shows. */
function streams() {
  return {
    info: vi.spyOn(console, "info").mockImplementation(() => undefined),
    warn: vi.spyOn(console, "warn").mockImplementation(() => undefined),
    error: vi.spyOn(console, "error").mockImplementation(() => undefined),
  };
}

describe("the log line", () => {
  it("is dated and levelled before it is named", () => {
    const out = streams();
    log("error", "worker.failed", { error: "TypeError" });

    const line = JSON.parse(String(out.error.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(Object.keys(line).slice(0, 3)).toEqual(["at", "level", "event"]);
    expect(line).toMatchObject({ level: "error", event: "worker.failed", error: "TypeError" });
    expect(Date.parse(String(line.at))).not.toBeNaN();
  });

  it("writes each level to its own stream, and to no other", () => {
    for (const level of ["info", "warn", "error"] as const) {
      const out = streams();
      log(level, "worker.started");
      for (const [stream, spy] of Object.entries(out)) {
        expect(spy.mock.calls, `${level} on console.${stream}`).toHaveLength(
          stream === level ? 1 : 0,
        );
      }
      vi.restoreAllMocks();
    }
  });

  it("keeps the numbers a scrubbed report would have blanked", () => {
    const out = streams();
    // The reason this line is not `captureException`'s: these never leave the
    // machine, so they are written as they are.
    log("error", "weekly-digest.failed", { ms: 1234, attempt: 2, day: "2026-09-14" });
    expect(JSON.parse(String(out.error.mock.calls[0]?.[0]))).toMatchObject({
      ms: 1234,
      attempt: 2,
      day: "2026-09-14",
    });
  });

  it("writes a line with no fields as the three fields alone", () => {
    const out = streams();
    log("warn", "storage.delete.deferred");
    expect(JSON.parse(String(out.warn.mock.calls[0]?.[0]))).toMatchObject({
      level: "warn",
      event: "storage.delete.deferred",
    });
    expect(Object.keys(JSON.parse(String(out.warn.mock.calls[0]?.[0])) as object)).toHaveLength(3);
  });
});
