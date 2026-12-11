import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { spanBounds, statementSpan } from "./driver-statement";

/** Which days a driver's statement covers, from the word in the URL. */

const THURSDAY = toBusinessDay("2026-10-15");

describe("statementSpan", () => {
  it("reads the three spans and falls back to this week", () => {
    expect(statementSpan("month")).toBe("month");
    expect(statementSpan("last-week")).toBe("last-week");
    expect(statementSpan("week")).toBe("week");
    expect(statementSpan("year")).toBe("week");
    expect(statementSpan(undefined)).toBe("week");
  });
});

describe("spanBounds", () => {
  it("runs this week and this month to today, and last week whole", () => {
    expect(spanBounds("week", THURSDAY)).toEqual({
      from: toBusinessDay("2026-10-12"),
      to: THURSDAY,
    });
    expect(spanBounds("last-week", THURSDAY)).toEqual({
      from: toBusinessDay("2026-10-05"),
      to: toBusinessDay("2026-10-11"),
    });
    expect(spanBounds("month", THURSDAY)).toEqual({
      from: toBusinessDay("2026-10-01"),
      to: THURSDAY,
    });
  });
});
