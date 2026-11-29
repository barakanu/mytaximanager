import { describe, expect, it } from "vitest";
import { ShortfallReason } from "./enums";
import { MONDAY_TO_FRIDAY, MONDAY_TO_SATURDAY, type Weekday } from "./operating-terms";
import { coverageByDay, coverageState } from "./coverage";
import { StandDownReason } from "./expectation";
import { type BusinessDay, toBusinessDay } from "./calendar/business-day";
import { type TestBike, bike, calendarOf, period, takings } from "./test/performance";

/** A fleet's coverage over a range, on a week with these working days DUE. */
const coverageOver = (
  fleet: readonly TestBike[],
  revenues: Parameters<typeof coverageByDay>[1],
  from: BusinessDay,
  to: BusinessDay,
  workingDays: readonly Weekday[],
) => coverageByDay(fleet, revenues, from, to, calendarOf(fleet, workingDays));

// Reference week: Monday 7 to Sunday 13 September 2026.
const MONDAY = toBusinessDay("2026-09-07");
const FRIDAY = toBusinessDay("2026-09-11");
const SATURDAY = toBusinessDay("2026-09-12");
const SUNDAY = toBusinessDay("2026-09-13");
const WEEKDAYS = ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11"];

describe("coverageByDay", () => {
  it("reports one row per working day a motorcycle was operable", () => {
    const coverage = coverageOver([bike(1, "2026-01-01")], [], MONDAY, SUNDAY, MONDAY_TO_FRIDAY);
    expect(coverage.map((row) => row.day)).toEqual(WEEKDAYS);
  });

  it("counts what is recorded against what was operable", () => {
    const coverage = coverageOver(
      [bike(1, "2026-01-01"), bike(2, "2026-01-01")],
      [takings(1, MONDAY, 6000)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(coverage).toEqual([{ day: MONDAY, operable: 2, recorded: 1, missing: 1 }]);
    const both = coverageOver(
      [bike(1, "2026-01-01"), bike(2, "2026-01-01")],
      [takings(1, MONDAY, 6000), takings(2, MONDAY, 6000)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(both).toEqual([{ day: MONDAY, operable: 2, recorded: 2, missing: 0 }]);
  });

  it("counts a day recorded as having no revenue as recorded", () => {
    // A rained-off day is an answer. A day nobody entered is a gap, and the
    // two must never be added together.
    const coverage = coverageOver(
      [bike(1, "2026-01-01")],
      [takings(1, MONDAY, 0, ShortfallReason.RAIN)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(coverage).toEqual([{ day: MONDAY, operable: 1, recorded: 1, missing: 0 }]);
  });

  it("skips days on which nothing was operable", () => {
    // Nothing in service yet: not a gap in the record, just no fleet.
    expect(coverageOver([bike(1, FRIDAY)], [], MONDAY, FRIDAY, MONDAY_TO_FRIDAY)).toEqual([
      { day: FRIDAY, operable: 1, recorded: 0, missing: 1 },
    ]);
  });

  it("ignores a revenue belonging to a day outside the range", () => {
    const coverage = coverageOver(
      [bike(1, "2026-01-01")],
      [takings(1, FRIDAY, 6000)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(coverage).toEqual([{ day: MONDAY, operable: 1, recorded: 0, missing: 1 }]);
  });

  it("follows the fleet's working days rather than assuming a week", () => {
    const sixDays = coverageOver(
      [bike(1, "2026-01-01")],
      [],
      SATURDAY,
      SATURDAY,
      MONDAY_TO_SATURDAY,
    );
    expect(sixDays).toHaveLength(1);
    expect(coverageOver([bike(1, "2026-01-01")], [], SATURDAY, SATURDAY, MONDAY_TO_FRIDAY)).toEqual(
      [],
    );
  });

  it("asks no entry of a motorcycle off the road or with nobody on duty", () => {
    const fleet = [
      bike(1, "2026-01-01"),
      bike(2, "2026-01-01", null, {
        standDowns: [{ ...period("2026-09-08", "2026-09-09"), reason: StandDownReason.REPAIR }],
      }),
      bike(3, "2026-01-01", null, { rides: [] }),
    ];
    expect(
      coverageOver(fleet, [], MONDAY, toBusinessDay("2026-09-10"), MONDAY_TO_FRIDAY).map((row) => [
        row.day,
        row.operable,
      ]),
    ).toEqual([
      ["2026-09-07", 2],
      ["2026-09-08", 1],
      ["2026-09-09", 1],
      ["2026-09-10", 2],
    ]);
  });

  it("stops counting a motorcycle once it has left the fleet", () => {
    const coverage = coverageOver(
      [bike(1, "2026-01-01", MONDAY)],
      [],
      MONDAY,
      FRIDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(coverage).toEqual([{ day: MONDAY, operable: 1, recorded: 0, missing: 1 }]);
  });
});

describe("coverageState", () => {
  const day = toBusinessDay;
  const today = day("2026-09-10");

  it("reads a day after today as still to come, whatever it holds", () => {
    expect(coverageState(day("2026-09-11"), today, 0, 3)).toBe("FUTURE");
  });

  it("reads a day with nothing recorded, or nothing owed, as empty", () => {
    expect(coverageState(today, today, 0, 3)).toBe("EMPTY");
    expect(coverageState(today, today, 0, 0)).toBe("EMPTY");
  });

  it("tells a day entered for part of the fleet from one entered for all of it", () => {
    expect(coverageState(today, today, 2, 3)).toBe("PARTIAL");
    expect(coverageState(today, today, 3, 3)).toBe("COMPLETE");
  });
});
