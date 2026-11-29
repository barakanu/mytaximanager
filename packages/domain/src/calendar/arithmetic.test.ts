import { describe, expect, it } from "vitest";
import { EVERY_DAY, MONDAY_TO_FRIDAY, MONDAY_TO_SATURDAY, type Weekday } from "../operating-terms";
import { refusal } from "../test/refusal";
import {
  addDays,
  addMonths,
  calendarBetween,
  dayCount,
  dayOfWeek,
  daysBetween,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  isWorkingDay,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  weeksCovered,
  workingDaysBetween,
} from "./arithmetic";
import { toBusinessDay } from "./business-day";

describe("working days", () => {
  it("follows the arrangement the fleet actually has", () => {
    // Saturday is a rest day on a Monday-to-Friday week and a working day on a
    // Monday-to-Saturday one.
    expect(isWorkingDay(toBusinessDay("2026-09-12"), MONDAY_TO_FRIDAY)).toBe(false);
    expect(isWorkingDay(toBusinessDay("2026-09-12"), MONDAY_TO_SATURDAY)).toBe(true);
    expect(isWorkingDay(toBusinessDay("2026-09-13"), MONDAY_TO_SATURDAY)).toBe(false);
    expect(isWorkingDay(toBusinessDay("2026-09-13"), EVERY_DAY)).toBe(true);
  });

  it("counts five days for a Monday-to-Friday week", () => {
    expect(
      workingDaysBetween(
        toBusinessDay("2026-09-07"),
        toBusinessDay("2026-09-13"),
        MONDAY_TO_FRIDAY,
      ),
    ).toEqual(["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11"]);
  });

  it("counts six where Saturday is worked, and seven where nothing stops", () => {
    expect(
      workingDaysBetween(
        toBusinessDay("2026-09-07"),
        toBusinessDay("2026-09-13"),
        MONDAY_TO_SATURDAY,
      ),
    ).toHaveLength(6);
    expect(
      workingDaysBetween(toBusinessDay("2026-09-07"), toBusinessDay("2026-09-13"), EVERY_DAY),
    ).toHaveLength(7);
  });

  it("supports a week that does not rest on the weekend", () => {
    // Friday and Saturday are the rest days in much of the world; nothing here
    // assumes otherwise.
    const sundayToThursday: readonly Weekday[] = [0, 1, 2, 3, 4];
    expect(isWorkingDay(toBusinessDay("2026-09-13"), sundayToThursday)).toBe(true);
    expect(isWorkingDay(toBusinessDay("2026-09-11"), sundayToThursday)).toBe(false);
  });
});

describe("ranges", () => {
  it("lists days inclusively", () => {
    expect(daysBetween(toBusinessDay("2026-09-07"), toBusinessDay("2026-09-09"))).toEqual([
      "2026-09-07",
      "2026-09-08",
      "2026-09-09",
    ]);
  });

  it("returns an empty list when bounds are reversed", () => {
    expect(daysBetween(toBusinessDay("2026-09-09"), toBusinessDay("2026-09-07"))).toEqual([]);
  });

  it("crosses month and year boundaries", () => {
    expect(addDays(toBusinessDay("2025-12-31"), 1)).toBe("2026-01-01");
    expect(addDays(toBusinessDay("2026-03-01"), -1)).toBe("2026-02-28");
  });

  it("walks the calendar with each day's weekday, across a leap day and a year", () => {
    const calendar = calendarBetween(toBusinessDay("2027-12-30"), toBusinessDay("2028-03-01"));
    expect(calendar).toHaveLength(63);
    expect(calendar.map((entry) => entry.day)).toEqual(
      daysBetween(toBusinessDay("2027-12-30"), toBusinessDay("2028-03-01")),
    );
    for (const entry of calendar) expect(entry.weekday).toBe(dayOfWeek(entry.day));
    expect(calendar.some((entry) => entry.day === "2028-02-29")).toBe(true);
    expect(calendarBetween(toBusinessDay("2026-09-09"), toBusinessDay("2026-09-07"))).toEqual([]);
    expect(() => calendarBetween(toBusinessDay("2026-02-30"), toBusinessDay("2026-03-01"))).toThrow(
      refusal("validation.dateFormat"),
    );
  });

  it("counts the weeks a span covers, both of its days included", () => {
    expect(weeksCovered(toBusinessDay("2026-09-07"), toBusinessDay("2026-09-20"))).toBe(2);
    expect(weeksCovered(toBusinessDay("2026-09-07"), toBusinessDay("2026-09-13"))).toBe(1);
    expect(weeksCovered(toBusinessDay("2026-09-07"), toBusinessDay("2026-09-07"))).toBe(1 / 7);
  });
});

describe("period bounds", () => {
  it("frames the week from Monday to Sunday", () => {
    // Weeks are reported Monday to Sunday everywhere; which days within one are
    // worked is a separate question.
    expect(startOfWeek(toBusinessDay("2026-09-09"))).toBe("2026-09-07");
    expect(startOfWeek(toBusinessDay("2026-09-13"))).toBe("2026-09-07");
    expect(startOfWeek(toBusinessDay("2026-09-07"))).toBe("2026-09-07");
    expect(endOfWeek(toBusinessDay("2026-09-09"))).toBe("2026-09-13");
  });

  it("frames the month", () => {
    expect(startOfMonth(toBusinessDay("2026-09-09"))).toBe("2026-09-01");
    expect(endOfMonth(toBusinessDay("2026-09-09"))).toBe("2026-09-30");
    expect(endOfMonth(toBusinessDay("2026-02-10"))).toBe("2026-02-28");
    expect(endOfMonth(toBusinessDay("2028-02-10"))).toBe("2028-02-29");
  });

  it("frames the calendar's quarter, whichever of its three months the day is in", () => {
    expect(startOfQuarter(toBusinessDay("2026-01-01"))).toBe("2026-01-01");
    expect(startOfQuarter(toBusinessDay("2026-03-31"))).toBe("2026-01-01");
    expect(startOfQuarter(toBusinessDay("2026-05-15"))).toBe("2026-04-01");
    expect(startOfQuarter(toBusinessDay("2026-09-09"))).toBe("2026-07-01");
    expect(startOfQuarter(toBusinessDay("2026-12-31"))).toBe("2026-10-01");
    expect(endOfQuarter(toBusinessDay("2026-01-01"))).toBe("2026-03-31");
    expect(endOfQuarter(toBusinessDay("2026-05-15"))).toBe("2026-06-30");
    expect(endOfQuarter(toBusinessDay("2026-09-09"))).toBe("2026-09-30");
    expect(endOfQuarter(toBusinessDay("2026-10-01"))).toBe("2026-12-31");
  });

  it("frames the year", () => {
    expect(startOfYear(toBusinessDay("2026-09-09"))).toBe("2026-01-01");
    expect(endOfYear(toBusinessDay("2026-09-09"))).toBe("2026-12-31");
    expect(endOfYear(toBusinessDay("2028-02-29"))).toBe("2028-12-31");
  });
});

describe("counting days", () => {
  const day = toBusinessDay("2026-09-25");

  it("counts whole days forwards and backwards, across a month end", () => {
    expect(dayCount(day, day)).toBe(0);
    expect(dayCount(day, toBusinessDay("2026-10-05"))).toBe(10);
    expect(dayCount(day, toBusinessDay("2026-09-20"))).toBe(-5);
    expect(dayCount(toBusinessDay("2026-02-27"), toBusinessDay("2026-03-01"))).toBe(2);
    expect(dayCount(toBusinessDay("2028-02-27"), toBusinessDay("2028-03-01"))).toBe(3);
  });

  it("holds a month-end date at the end of the month it lands in", () => {
    expect(addMonths(toBusinessDay("2026-01-31"), 1)).toBe("2026-02-28");
    expect(addMonths(toBusinessDay("2028-01-31"), 1)).toBe("2028-02-29");
    expect(addMonths(toBusinessDay("2026-11-30"), 3)).toBe("2027-02-28");
    expect(addMonths(toBusinessDay("2026-09-15"), 12)).toBe("2027-09-15");
  });
});
