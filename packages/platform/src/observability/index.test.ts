import { afterEach, describe, expect, it, vi } from "vitest";
import { captureException, trackEvent } from "./index";
import { disarmForTests } from "./state";

afterEach(() => {
  disarmForTests();
  vi.restoreAllMocks();
});

/** What a failing Prisma write, a signed URL and a person's address look like in a message. */
function leakyError(): Error & { code: string } {
  const error = new Error(
    "Unique constraint failed: Key (email)=(ada.lovelace@example.com) already exists; " +
      "amount 125000 at https://files.example.com/b/k.jpg?X-Amz-Signature=abcdef0123456789abcdef0123",
  ) as Error & { code: string };
  error.name = "PrismaClientKnownRequestError";
  error.code = "P2002";
  return error;
}

function lineOf(spy: { mock: { calls: unknown[][] } }, index = 0): Record<string, unknown> {
  return JSON.parse(String(spy.mock.calls[index]?.[0])) as Record<string, unknown>;
}

describe("observability", () => {
  it("logs exceptions as JSON without throwing", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    captureException(new Error("boom"), { digest: "abc" });
    expect(error).toHaveBeenCalledOnce();
    expect(lineOf(error)).toMatchObject({
      event: "exception",
      service: "mtm",
      error: "Error",
      digest: "abc",
      reported: true,
    });
  });

  it("dates, levels and names every line, in that order", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    captureException(new Error("boom"));
    trackEvent("page.view");

    // The same three fields, in the same order, as every line `log` writes: a
    // reader tells a fault from an event without knowing which process wrote
    // the line.
    for (const spy of [error, info]) {
      expect(Object.keys(lineOf(spy)).slice(0, 3)).toEqual(["at", "level", "event"]);
    }
    expect(lineOf(error).level).toBe("error");
    expect(lineOf(info).level).toBe("info");
  });

  it("writes one line under the caller's name for what failed", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    captureException(new TypeError("smtp down"), { job: "weekly-digest" }, "weekly-digest.failed");

    // One failure, one line: the name says what failed — no second
    // `exception` line beside it.
    expect(error).toHaveBeenCalledOnce();
    expect(lineOf(error)).toMatchObject({
      level: "error",
      event: "weekly-digest.failed",
      job: "weekly-digest",
      error: "TypeError",
      reported: true,
    });
  });

  it("logs an error's class, code and frames, never its message", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    captureException(leakyError(), { job: "weekly-digest", note: "for ada.lovelace@example.com" });
    const raw = String(output.mock.calls[0]?.[0]);
    const line = JSON.parse(raw) as Record<string, unknown>;

    expect(line).toMatchObject({
      error: "PrismaClientKnownRequestError",
      code: "P2002",
      job: "weekly-digest",
      note: "for [email]",
    });
    expect(Array.isArray(line.frames)).toBe(true);
    expect(raw).not.toContain("lovelace");
    expect(raw).not.toContain("125000");
    expect(raw).not.toContain("Signature");
    expect(line).not.toHaveProperty("message");
  });

  it("logs product events without PII fields required", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    trackEvent("page.view", { path: "/dashboard" });
    expect(lineOf(info)).toMatchObject({ event: "product", name: "page.view", path: "/dashboard" });
  });
});
