import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS } from "../operating-terms";
import { businessDay } from "../test/arbitraries";
import {
  addDays,
  addMonths,
  calendarBetween,
  dayCount,
  dayOfWeek,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  weeksCovered,
} from "./arithmetic";
import { businessDayOf, businessDayToDate, civilTimeOf, dateToBusinessDay } from "./business-day";

/** Day arithmetic over every day from 1970 to 2100, not the handful an example names. */

const shift = fc.integer({ min: -20_000, max: 20_000 });

describe("counting and shifting days", () => {
  it("counts back exactly the days a shift moved", () => {
    fc.assert(
      fc.property(businessDay, shift, (day, count) => {
        const moved = addDays(day, count);
        expect(dayCount(day, moved)).toBe(count);
        expect(addDays(moved, -count)).toBe(day);
      }),
    );
  });

  // Builds calendars up to 800 days under v8 coverage; wall-clock budget for a
  // loaded `pnpm check`, not a shorter property.
  it("walks a range one day at a time, both ends included", () => {
    fc.assert(
      fc.property(businessDay, fc.integer({ min: 0, max: 800 }), (from, span) => {
        const to = addDays(from, span);
        const calendar = calendarBetween(from, to);
        expect(calendar).toHaveLength(span + 1);
        expect(calendar[0]?.day).toBe(from);
        expect(calendar.at(-1)?.day).toBe(to);
        calendar.forEach((entry, index) => {
          expect(entry.day).toBe(addDays(from, index));
          expect(entry.weekday).toBe(dayOfWeek(entry.day));
        });
        expect(weeksCovered(from, to) * 7).toBeCloseTo(span + 1, 9);
      }),
    );
  }, 20_000);
});

describe("weeks and months", () => {
  it("frames every day in the Monday-to-Sunday week that holds it", () => {
    fc.assert(
      fc.property(businessDay, (day) => {
        const monday = startOfWeek(day);
        expect(dayOfWeek(monday)).toBe(1);
        expect(dayOfWeek(endOfWeek(day))).toBe(0);
        expect(monday <= day && day <= endOfWeek(day)).toBe(true);
        expect(dayCount(monday, endOfWeek(day))).toBe(6);
      }),
    );
  });

  it("frames every day in its quarter and its year, each starting where the last one ended", () => {
    fc.assert(
      fc.property(businessDay, (day) => {
        const quarter = startOfQuarter(day);
        expect(quarter <= day && day <= endOfQuarter(day)).toBe(true);
        expect(["01-01", "04-01", "07-01", "10-01"]).toContain(quarter.slice(5));
        expect(startOfQuarter(addDays(endOfQuarter(day), 1))).toBe(addDays(endOfQuarter(day), 1));
        expect(startOfQuarter(addDays(quarter, -1))).not.toBe(quarter);

        expect(startOfYear(day) <= quarter && endOfQuarter(day) <= endOfYear(day)).toBe(true);
        expect(addDays(endOfYear(day), 1)).toBe(startOfYear(addDays(endOfYear(day), 1)));
      }),
    );
  });

  it("frames every day in its month, and a month on stays within the month it lands in", () => {
    fc.assert(
      fc.property(businessDay, fc.integer({ min: -36, max: 36 }), (day, months) => {
        expect(startOfMonth(day) <= day && day <= endOfMonth(day)).toBe(true);
        expect(addDays(endOfMonth(day), 1).slice(8)).toBe("01");
        const later = addMonths(day, months);
        expect(Number(later.slice(8))).toBeLessThanOrEqual(Number(day.slice(8)));
        const monthsApart =
          (Number(later.slice(0, 4)) - Number(day.slice(0, 4))) * 12 +
          (Number(later.slice(5, 7)) - Number(day.slice(5, 7)));
        expect(monthsApart).toBe(months);
      }),
    );
  });
});

describe("the day an instant belongs to", () => {
  const instant = fc.date({
    min: new Date("1970-01-02T00:00:00Z"),
    max: new Date("2100-12-30T00:00:00Z"),
    noInvalidDate: true,
  });
  // Every example's zone, UTC, and the two furthest from it either way.
  const zone = fc.constantFrom(
    "UTC",
    ...Object.values(EXAMPLE_TERMS).map((terms) => terms.timeZone),
    "Pacific/Kiritimati",
    "Pacific/Pago_Pago",
  );

  it("is UTC's calendar day in UTC, and the database boundary round-trips it", () => {
    fc.assert(
      fc.property(instant, (at) => {
        const day = businessDayOf(at, "UTC");
        expect(day).toBe(dateToBusinessDay(at));
        expect(dateToBusinessDay(businessDayToDate(day))).toBe(day);
      }),
    );
  });

  it("is at most a day either side of UTC's, and reads the clock the zone shows", () => {
    fc.assert(
      fc.property(instant, zone, (at, timeZone) => {
        const day = businessDayOf(at, timeZone);
        expect(Math.abs(dayCount(dateToBusinessDay(at), day))).toBeLessThanOrEqual(1);
        const civil = civilTimeOf(at, timeZone);
        expect(civil.hour).toBeGreaterThanOrEqual(0);
        expect(civil.hour).toBeLessThanOrEqual(23);
        expect(civil.second).toBe(at.getUTCSeconds());
        // The wall clock is the instant moved by the zone's offset, never more
        // than fourteen hours, and on the day the instant belongs to.
        const wall = Date.UTC(
          civil.year,
          civil.month - 1,
          civil.day,
          civil.hour,
          civil.minute,
          civil.second,
        );
        const offset = wall - Math.floor(at.getTime() / 1000) * 1000;
        expect(Math.abs(offset)).toBeLessThanOrEqual(14 * 3_600_000);
        expect(dateToBusinessDay(new Date(wall))).toBe(day);
      }),
    );
  });
});
