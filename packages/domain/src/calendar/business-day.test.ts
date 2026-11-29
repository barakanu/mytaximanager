import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS } from "../operating-terms";
import { refusal } from "../test/refusal";
import {
  type BusinessDay,
  businessDayOf,
  businessDayOrNull,
  businessDayToDate,
  civilTimeOf,
  dateToBusinessDay,
  toBusinessDay,
  todayIn,
  zonedInstant,
} from "./business-day";

describe("toBusinessDay", () => {
  it("accepts a well-formed date", () => {
    expect(toBusinessDay("2026-09-07")).toBe("2026-09-07");
  });

  it("rejects a non-conforming format", () => {
    expect(() => toBusinessDay("07/09/2026")).toThrow(refusal("validation.dateFormat"));
    expect(() => toBusinessDay("2026-9-7")).toThrow(refusal("validation.dateFormat"));
  });

  it("rejects a date that does not exist", () => {
    expect(() => toBusinessDay("2026-02-30")).toThrow(refusal("validation.dateFormat"));
    expect(() => toBusinessDay("2026-13-01")).toThrow(refusal("validation.dateFormat"));
  });

  it("handles leap years", () => {
    expect(toBusinessDay("2028-02-29")).toBe("2028-02-29");
    expect(() => toBusinessDay("2026-02-29")).toThrow(refusal("validation.dateFormat"));
  });

  it("reads anything else as no day at all, rather than throwing", () => {
    expect(businessDayOrNull("2026-09-07")).toBe("2026-09-07");
    expect(businessDayOrNull("2026-02-30")).toBeNull();
    expect(businessDayOrNull("")).toBeNull();
    expect(businessDayOrNull(20260907)).toBeNull();
    expect(businessDayOrNull(undefined)).toBeNull();
  });

  it("is the only way a string becomes a day", () => {
    // @ts-expect-error a string that has not been through toBusinessDay is not a day
    const unchecked: BusinessDay = "2026-09-07";
    const checked: BusinessDay = toBusinessDay(unchecked);
    expect(checked).toBe("2026-09-07");
  });
});

describe("database boundary", () => {
  it("anchors the day at UTC midnight for a DATE column", () => {
    expect(businessDayToDate(toBusinessDay("2026-09-07")).toISOString()).toBe(
      "2026-09-07T00:00:00.000Z",
    );
  });

  it("round-trips without shifting", () => {
    expect(dateToBusinessDay(businessDayToDate(toBusinessDay("2026-01-01")))).toBe("2026-01-01");
    expect(dateToBusinessDay(businessDayToDate(toBusinessDay("2025-12-31")))).toBe("2025-12-31");
  });
});

describe("the day an instant belongs to", () => {
  // The pegged example's zone: UTC+1 all year, no daylight saving.
  const UTC_PLUS_ONE = EXAMPLE_TERMS.pegged.timeZone;
  const SAO_PAULO = EXAMPLE_TERMS.saoPaulo.timeZone;
  const TOKYO = EXAMPLE_TERMS.osaka.timeZone;
  const PARIS = EXAMPLE_TERMS.marseille.timeZone;

  it("uses the fleet's own calendar, not the reader's", () => {
    // An hour ahead of UTC: 23:30 there is still the same evening.
    expect(businessDayOf(new Date("2026-09-07T22:30:00.000Z"), UTC_PLUS_ONE)).toBe("2026-09-07");
    expect(businessDayOf(new Date("2026-09-07T23:30:00.000Z"), UTC_PLUS_ONE)).toBe("2026-09-08");
  });

  it("handles a zone behind UTC", () => {
    // São Paulo is UTC−3: an instant already past midnight in London is still
    // the previous evening there.
    expect(businessDayOf(new Date("2026-09-08T01:00:00.000Z"), SAO_PAULO)).toBe("2026-09-07");
  });

  it("handles a zone well ahead of UTC", () => {
    // Tokyo is UTC+9: mid-afternoon in London is already the next day there.
    expect(businessDayOf(new Date("2026-09-07T16:00:00.000Z"), TOKYO)).toBe("2026-09-08");
  });

  it("follows daylight saving where a zone observes it", () => {
    // Paris is UTC+2 in August and UTC+1 in December. The same clock time on
    // either side of the change must still land on the right day.
    expect(businessDayOf(new Date("2026-08-31T22:30:00.000Z"), PARIS)).toBe("2026-09-01");
    expect(businessDayOf(new Date("2026-12-31T22:30:00.000Z"), PARIS)).toBe("2026-12-31");
  });

  it("reports one instant differently for each fleet", () => {
    const instant = new Date("2026-09-07T23:00:00.000Z");
    expect(businessDayOf(instant, SAO_PAULO)).toBe("2026-09-07");
    expect(businessDayOf(instant, UTC_PLUS_ONE)).toBe("2026-09-08");
    expect(businessDayOf(instant, TOKYO)).toBe("2026-09-08");
  });

  it("reads today from the same clock", () => {
    const noon = new Date("2026-09-07T12:00:00.000Z");
    expect(todayIn(EXAMPLE_TERMS.pegged, noon)).toBe("2026-09-07");
    expect(todayIn(EXAMPLE_TERMS.osaka, noon)).toBe("2026-09-07");
  });

  it("reads every field of the wall clock there, by name", () => {
    // UTC+1: a quarter past eleven at night in London is past midnight there.
    expect(civilTimeOf(new Date("2026-09-13T23:30:15Z"), UTC_PLUS_ONE)).toEqual({
      year: 2026,
      month: 9,
      day: 14,
      hour: 0,
      minute: 30,
      second: 15,
    });
    // Midnight reads as hour 0, never 24.
    expect(civilTimeOf(new Date("2026-09-13T23:00:00Z"), UTC_PLUS_ONE).hour).toBe(0);
  });
});

describe("the instant a wall-clock time occurs", () => {
  // The pegged example's zone: UTC+1 all year, no daylight saving.
  const UTC_PLUS_ONE = EXAMPLE_TERMS.pegged.timeZone;
  const SAO_PAULO = EXAMPLE_TERMS.saoPaulo.timeZone;
  const TOKYO = EXAMPLE_TERMS.osaka.timeZone;
  const PARIS = EXAMPLE_TERMS.marseille.timeZone;
  const at = (day: string, hour: number, minute: number, zone: string) =>
    zonedInstant(toBusinessDay(day), hour, minute, zone).toISOString();

  it("places a wall-clock time in a zone without daylight saving", () => {
    expect(at("2026-09-14", 19, 0, UTC_PLUS_ONE)).toBe("2026-09-14T18:00:00.000Z");
    expect(at("2026-01-05", 8, 0, UTC_PLUS_ONE)).toBe("2026-01-05T07:00:00.000Z");
    expect(at("2026-09-14", 19, 0, "UTC")).toBe("2026-09-14T19:00:00.000Z");
  });

  it("crosses the UTC date line in either direction", () => {
    // Monday 08:00 in Tokyo is still Sunday in UTC.
    expect(at("2026-09-14", 8, 0, TOKYO)).toBe("2026-09-13T23:00:00.000Z");
    // Monday 23:00 in São Paulo is already Tuesday in UTC.
    expect(at("2026-09-14", 23, 0, SAO_PAULO)).toBe("2026-09-15T02:00:00.000Z");
  });

  it("stays exact on either side of a daylight-saving change", () => {
    expect(at("2026-03-28", 19, 0, PARIS)).toBe("2026-03-28T18:00:00.000Z");
    expect(at("2026-03-29", 19, 0, PARIS)).toBe("2026-03-29T17:00:00.000Z");
  });

  it("moves a time the clocks skip past the gap instead of failing", () => {
    // 02:30 does not exist in Paris on 29 March 2026.
    expect(at("2026-03-29", 2, 30, PARIS)).toBe("2026-03-29T01:30:00.000Z");
  });

  it("picks one occurrence of a time the clocks repeat", () => {
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(
      at("2026-10-25", 2, 30, PARIS),
    );
  });

  it("is read back as the same day and time by civilTimeOf", () => {
    for (const zone of [UTC_PLUS_ONE, SAO_PAULO, TOKYO, PARIS]) {
      const instant = zonedInstant(toBusinessDay("2026-06-15"), 7, 30, zone);
      expect(civilTimeOf(instant, zone)).toMatchObject({ month: 6, day: 15, hour: 7, minute: 30 });
      expect(businessDayOf(instant, zone)).toBe("2026-06-15");
    }
  });
});
