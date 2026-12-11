import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { readExpenseScope } from "./expense-scope";
import {
  MOST_SEARCH_CHARACTERS,
  firstParam,
  flagParam,
  idParam,
  readSearchTerm,
  resolveDayParam,
  resolveMonthParam,
} from "./search-params";

const RECORD = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";

describe("firstParam", () => {
  it("reads a single value, the first of a repeated one, and nothing when absent", () => {
    expect(firstParam("a")).toBe("a");
    expect(firstParam(["a", "b"])).toBe("a");
    expect(firstParam([])).toBeUndefined();
    expect(firstParam(undefined)).toBeUndefined();
  });

  it("reads a route handler's missing parameter as absent, not as a value", () => {
    // `URLSearchParams.get` answers `null`; a page's `searchParams` leaves the key out.
    expect(firstParam(null)).toBeUndefined();
  });

  it("keeps an empty value, which is not the same as none", () => {
    expect(firstParam("")).toBe("");
  });
});

describe("idParam", () => {
  it("reads an id", () => {
    expect(idParam(RECORD)).toBe(RECORD);
    expect(idParam([RECORD, "junk"])).toBe(RECORD);
  });

  it("drops what no record could be called, so a hand-edited link filters on nobody", () => {
    expect(idParam("7")).toBeUndefined();
    expect(idParam("")).toBeUndefined();
    expect(idParam(["junk", RECORD])).toBeUndefined();
    expect(idParam(undefined)).toBeUndefined();
  });

  it("keeps only a record still on offer, when the form says what it offers", () => {
    expect(idParam(RECORD, [{ id: RECORD }])).toBe(RECORD);
    // A motorcycle since sold, named by an old link: the choice stays open.
    expect(idParam(RECORD, [])).toBeUndefined();
    expect(idParam("7", [{ id: "7" }])).toBeUndefined();
  });
});

describe("flagParam", () => {
  it("is on only for the value the screen writes", () => {
    expect(flagParam("1")).toBe(true);
    expect(flagParam("all", "all")).toBe(true);
    expect(flagParam(["all", "none"], "all")).toBe(true);
  });

  it("is off when absent, empty or anything else", () => {
    expect(flagParam(undefined)).toBe(false);
    expect(flagParam("")).toBe(false);
    expect(flagParam("0")).toBe(false);
    expect(flagParam("1", "all")).toBe(false);
    expect(flagParam(["none", "all"], "all")).toBe(false);
  });
});

describe("resolveDayParam", () => {
  const TODAY = toBusinessDay("2026-09-09");
  const START = toBusinessDay("2025-03-12");

  it("returns the day asked for", () => {
    expect(resolveDayParam("2026-06-01", TODAY, START)).toBe("2026-06-01");
  });

  it("falls back to today when nothing is asked for", () => {
    expect(resolveDayParam(undefined, TODAY, START)).toBe(TODAY);
    expect(resolveDayParam("", TODAY, START)).toBe(TODAY);
  });

  it("clamps a day the fleet has not reached", () => {
    expect(resolveDayParam("2099-01-01", TODAY, START)).toBe(TODAY);
  });

  it("falls back rather than failing on a date that is not one", () => {
    // A link shared between two people outlives the day it was written on, and
    // a hand-edited URL should not produce an error page.
    expect(resolveDayParam("01/09/2026", TODAY, START)).toBe(TODAY);
    expect(resolveDayParam("2026-02-30", TODAY, START)).toBe(TODAY);
    expect(resolveDayParam("yesterday", TODAY, START)).toBe(TODAY);
  });

  it("reads the first value when the parameter is repeated", () => {
    expect(resolveDayParam(["2026-06-01", "2026-07-01"], TODAY, START)).toBe("2026-06-01");
  });

  it("opens the activity's first day for a day before it, unless the day has no floor", () => {
    expect(resolveDayParam("2020-01-01", TODAY, START)).toBe(START);
    expect(resolveDayParam(START, TODAY, START)).toBe(START);
    expect(resolveDayParam("2020-01-01", TODAY, null)).toBe("2020-01-01");
  });
});

describe("resolveMonthParam", () => {
  const TODAY = toBusinessDay("2026-09-25");
  const START = toBusinessDay("2025-03-12");

  it("answers the month under way when nothing, or nonsense, is asked for", () => {
    expect(resolveMonthParam(undefined, TODAY, START)).toBe("2026-09-01");
    expect(resolveMonthParam("", TODAY, START)).toBe("2026-09-01");
    expect(resolveMonthParam("2026-9", TODAY, START)).toBe("2026-09-01");
    expect(resolveMonthParam("2026-13", TODAY, START)).toBe("2026-09-01");
    expect(resolveMonthParam("last", TODAY, START)).toBe("2026-09-01");
  });

  it("opens a past month on its first day, and the first of a repeated parameter", () => {
    expect(resolveMonthParam("2026-08", TODAY, START)).toBe("2026-08-01");
    expect(resolveMonthParam(["2025-12", "2026-08"], TODAY, START)).toBe("2025-12-01");
  });

  it("opens the activity's first month for a month before it", () => {
    expect(resolveMonthParam("2020-01", TODAY, START)).toBe("2025-03-01");
    expect(resolveMonthParam("2025-03", TODAY, START)).toBe("2025-03-01");
  });

  it("never opens a month the fleet has not reached", () => {
    expect(resolveMonthParam("2026-10", TODAY, START)).toBe("2026-09-01");
    expect(resolveMonthParam("2027-01", TODAY, START)).toBe("2026-09-01");
  });
});

describe("readSearchTerm", () => {
  it("reads the words, trimmed", () => {
    expect(readSearchTerm("  tyres ")).toBe("tyres");
  });

  it("reads the first value when the parameter is repeated", () => {
    expect(readSearchTerm(["tyres", "fuel"])).toBe("tyres");
  });

  it("is empty when there is nothing to search for", () => {
    expect(readSearchTerm(undefined)).toBe("");
    expect(readSearchTerm(null)).toBe("");
    expect(readSearchTerm("   ")).toBe("");
  });

  it("cuts a term longer than the search box accepts", () => {
    // The box stops at the cap; a URL written by hand does not.
    const long = "x".repeat(MOST_SEARCH_CHARACTERS + 50);
    expect(readSearchTerm(long)).toHaveLength(MOST_SEARCH_CHARACTERS);
  });

  it("is the cap the expenses screen and its export read with", () => {
    const long = "x".repeat(MOST_SEARCH_CHARACTERS + 50);
    expect(readExpenseScope({ q: long }).q).toBe(readSearchTerm(long));
    expect(readExpenseScope({ q: "   " }).q).toBeUndefined();
  });
});
