import { EXAMPLE_TERMS } from "@mtm/domain";
import { describe, expect, it } from "vitest";
import { DATE_TIME_FORMATS, type DateTimeFormatName, weekdayDate } from "./formats";

/**
 * Which family each name belongs to, written out rather than read off the
 * table — a test that took its answer from the thing it is checking would
 * agree with any mistake. Adding a format means adding its name here, and that
 * is exactly the moment to decide whether it renders a business day or an
 * instant.
 */
const BUSINESS_DAY_FORMATS = [
  "dayNumeric",
  "dayNumericNoYear",
  "dayShort",
  "dayShortWeekday",
  "dayShortWeekdayYear",
  "dayLong",
  "dayLongNoYear",
  "dayFull",
  "dayFullNoYear",
  "monthShort",
  "monthLong",
  "year",
  "weekdayShort",
  "weekdayLong",
  "dayOfMonth",
] as const satisfies readonly DateTimeFormatName[];

const INSTANT_FORMATS = [
  "instantNumeric",
  "instantLong",
  "instantShortWithTime",
  "instantFullWithTime",
  "instantTime",
] as const satisfies readonly DateTimeFormatName[];

/** A Wednesday, and a moment on it. Both fall on the same day in UTC. */
const DAY = new Date("2026-09-02T00:00:00.000Z");
const INSTANT = new Date("2026-09-02T14:05:00.000Z");

describe("DATE_TIME_FORMATS", () => {
  it("says of every format which kind of date it renders", () => {
    expect([...BUSINESS_DAY_FORMATS, ...INSTANT_FORMATS].toSorted()).toEqual(
      Object.keys(DATE_TIME_FORMATS).toSorted(),
    );
  });

  it("reads a business day back in the zone it was written in", () => {
    for (const name of BUSINESS_DAY_FORMATS) {
      expect(DATE_TIME_FORMATS[name], name).toMatchObject({ timeZone: "UTC" });
    }
  });

  it("leaves an instant's zone to the fleet's configuration", () => {
    for (const name of INSTANT_FORMATS) {
      expect(DATE_TIME_FORMATS[name], name).not.toHaveProperty("timeZone");
    }
  });

  /**
   * What each name actually prints. The names are the only thing a screen
   * sees, so the table they stand for belongs somewhere a reader can check it
   * without running the application.
   */
  it("renders each name the way a French reader writes it", () => {
    const rendered = (name: DateTimeFormatName, value: Date, timeZone?: string) =>
      new Intl.DateTimeFormat("fr", { timeZone, ...DATE_TIME_FORMATS[name] }).format(value);

    expect({
      dayNumeric: rendered("dayNumeric", DAY),
      dayNumericNoYear: rendered("dayNumericNoYear", DAY),
      dayShort: rendered("dayShort", DAY),
      dayShortWeekday: rendered("dayShortWeekday", DAY),
      dayShortWeekdayYear: rendered("dayShortWeekdayYear", DAY),
      dayLong: rendered("dayLong", DAY),
      dayLongNoYear: rendered("dayLongNoYear", DAY),
      dayFull: rendered("dayFull", DAY),
      dayFullNoYear: rendered("dayFullNoYear", DAY),
      monthShort: rendered("monthShort", DAY),
      year: rendered("year", DAY),
      weekdayShort: rendered("weekdayShort", DAY),
      weekdayLong: rendered("weekdayLong", DAY),
      dayOfMonth: rendered("dayOfMonth", DAY),
    }).toEqual({
      dayNumeric: "02/09/26",
      dayNumericNoYear: "02/09",
      dayShort: "2 sept.",
      dayShortWeekday: "mer. 2 sept.",
      dayShortWeekdayYear: "mer. 2 sept. 2026",
      dayLong: "2 septembre 2026",
      dayLongNoYear: "2 septembre",
      dayFull: "mercredi 2 septembre 2026",
      dayFullNoYear: "mercredi 2 septembre",
      monthShort: "sept. 26",
      year: "2026",
      weekdayShort: "mer.",
      weekdayLong: "mercredi",
      dayOfMonth: "2",
    });

    // The zone an instant format leaves out is supplied by its caller; here,
    // the pegged example's, an hour ahead of UTC.
    const zone = EXAMPLE_TERMS.pegged.timeZone;
    expect({
      instantNumeric: rendered("instantNumeric", INSTANT, zone),
      instantLong: rendered("instantLong", INSTANT, zone),
      instantShortWithTime: rendered("instantShortWithTime", INSTANT, zone),
      instantFullWithTime: rendered("instantFullWithTime", INSTANT, zone),
      instantTime: rendered("instantTime", INSTANT, zone),
    }).toEqual({
      instantNumeric: "02/09/26",
      instantLong: "2 septembre 2026",
      instantShortWithTime: "2 sept., 15:05",
      instantFullWithTime: "mercredi 2 septembre à 15:05",
      instantTime: "15:05",
    });
  });

  /**
   * The reason the two families exist. East of UTC the mistake costs nothing;
   * one deployment further west and a business day read in the fleet's zone is
   * yesterday's date, on a page of figures.
   */
  it("would show the day before if a business day were read in a western zone", () => {
    const inUtc = new Intl.DateTimeFormat("fr", DATE_TIME_FORMATS.dayFull).format(DAY);
    const inSaoPaulo = new Intl.DateTimeFormat("fr", {
      ...DATE_TIME_FORMATS.dayFull,
      timeZone: EXAMPLE_TERMS.saoPaulo.timeZone,
    }).format(DAY);

    expect(inUtc).toBe("mercredi 2 septembre 2026");
    expect(inSaoPaulo).toBe("mardi 1 septembre 2026");
  });
});

describe("weekdayDate", () => {
  it("falls on the weekday asked for, Sunday first, read as a business day", () => {
    const name = (weekday: number) =>
      new Intl.DateTimeFormat("en", DATE_TIME_FORMATS.weekdayShort).format(weekdayDate(weekday));
    expect([0, 1, 2, 3, 4, 5, 6].map(name)).toEqual([
      "Sun",
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
    ]);
  });
});
