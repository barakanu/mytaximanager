import { describe, expect, it } from "vitest";
import type { BusinessDay } from "@mtm/domain";
import type { WeekDay } from "@mtm/services";
import { dayRuns } from "./day-runs";

const day = (date: string, state: WeekDay["state"], standDown: WeekDay["standDown"] = null) =>
  ({
    day: date as BusinessDay,
    state,
    amount: state === "RECORDED" ? 6_000 : 0,
    reason: null,
    standDown,
    revenueId: null,
    maintenanceShare: 0,
  }) satisfies WeekDay;

/** Each run as the days it holds, by their day of the month. */
const shape = (days: readonly WeekDay[]) =>
  dayRuns(days).map((run) => run.map((entry) => entry.day.slice(8)).join("+"));

describe("a motorcycle's week as runs of days", () => {
  it("joins the days a motorcycle is off the road for one reason", () => {
    expect(
      shape([
        day("2026-09-28", "STOOD_DOWN", "REPAIR"),
        day("2026-09-29", "STOOD_DOWN", "REPAIR"),
        day("2026-09-30", "STOOD_DOWN", "REPAIR"),
      ]),
    ).toEqual(["28+29+30"]);
  });

  it("starts a new run where the reason changes", () => {
    expect(
      shape([
        day("2026-09-28", "STOOD_DOWN", "REPAIR"),
        day("2026-09-29", "STOOD_DOWN", "PAPERS"),
        day("2026-09-30", "STOOD_DOWN", "PAPERS"),
      ]),
    ).toEqual(["28", "29+30"]);
  });

  it("joins days with nobody on duty, and days not expected on the road", () => {
    expect(
      shape([
        day("2026-09-28", "NOT_IN_SERVICE"),
        day("2026-09-29", "NOT_IN_SERVICE"),
        day("2026-09-30", "RECORDED"),
        day("2026-10-01", "NO_DRIVER"),
        day("2026-10-02", "NO_DRIVER"),
      ]),
    ).toEqual(["28+29", "30", "01+02"]);
  });

  it("keeps every day with a figure, a record or an entry to make as its own cell", () => {
    expect(
      shape([
        day("2026-09-28", "RECORDED"),
        day("2026-09-29", "RECORDED"),
        day("2026-09-30", "NONE"),
        day("2026-10-01", "MISSING"),
        day("2026-10-02", "MISSING"),
      ]),
    ).toEqual(["28", "29", "30", "01", "02"]);
    expect(shape([day("2026-09-28", "AHEAD"), day("2026-09-29", "AHEAD")])).toEqual(["28", "29"]);
  });

  it("holds every day exactly once, in order", () => {
    const week = [
      day("2026-09-28", "STOOD_DOWN", "REPAIR"),
      day("2026-09-29", "STOOD_DOWN", "REPAIR"),
      day("2026-09-30", "RECORDED"),
      day("2026-10-01", "NO_DRIVER"),
      day("2026-10-02", "MISSING"),
    ];
    expect(dayRuns(week).flat()).toEqual(week);
    expect(dayRuns([])).toEqual([]);
  });
});
