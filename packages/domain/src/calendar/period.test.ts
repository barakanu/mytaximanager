import { describe, expect, it } from "vitest";
import { toBusinessDay } from "./business-day";
import { previousPeriod } from "./period";

// Wednesday 9 September 2026. The week runs Monday 7 to Sunday 13.
const TODAY = toBusinessDay("2026-09-09");
const EARLIEST = toBusinessDay("2026-01-05");

describe("previousPeriod", () => {
  it("sets this week so far against the same days of last week", () => {
    expect(
      previousPeriod({ from: toBusinessDay("2026-09-07"), to: TODAY, preset: "week" }),
    ).toEqual({ from: "2026-08-31", to: "2026-09-02" });
  });

  it("sets this month so far against the same days of last month, never past its end", () => {
    expect(
      previousPeriod({ from: toBusinessDay("2026-09-01"), to: TODAY, preset: "month" }),
    ).toEqual({ from: "2026-08-01", to: "2026-08-09" });
    expect(
      previousPeriod({
        from: toBusinessDay("2026-03-01"),
        to: toBusinessDay("2026-03-31"),
        preset: "month",
      }),
    ).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("sets last month against the whole month before", () => {
    expect(
      previousPeriod({
        from: toBusinessDay("2026-03-01"),
        to: toBusinessDay("2026-03-31"),
        preset: "lastMonth",
      }),
    ).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("sets any other window against as many days just before it", () => {
    expect(
      previousPeriod({ from: toBusinessDay("2026-06-18"), to: TODAY, preset: "quarter" }),
    ).toEqual({ from: "2026-03-26", to: "2026-06-17" });
    expect(
      previousPeriod({
        from: toBusinessDay("2026-08-10"),
        to: toBusinessDay("2026-08-16"),
        preset: "custom",
      }),
    ).toEqual({ from: "2026-08-03", to: "2026-08-09" });
    // A single day is compared with the day before it.
    expect(previousPeriod({ from: TODAY, to: TODAY, preset: "custom" })).toEqual({
      from: "2026-09-08",
      to: "2026-09-08",
    });
  });

  it("has nothing to compare since the start with", () => {
    expect(previousPeriod({ from: EARLIEST, to: TODAY, preset: "all" })).toBeNull();
  });

  it("has nothing to compare with before the books' first day", () => {
    const week = { from: toBusinessDay("2026-09-07"), to: TODAY, preset: "week" } as const;
    // The books opened last Wednesday: last week's Monday holds nothing.
    expect(previousPeriod(week, toBusinessDay("2026-09-02"))).toBeNull();
    // Opened on last week's Monday, the comparison stands.
    expect(previousPeriod(week, toBusinessDay("2026-08-31"))).toEqual({
      from: "2026-08-31",
      to: "2026-09-02",
    });
  });
});
