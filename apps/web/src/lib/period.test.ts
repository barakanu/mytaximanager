import { describe, expect, it } from "vitest";
import {
  COMPARED_WITH_KEYS,
  comparedWithKey,
  monthQuery,
  periodQuery,
  presetRange,
  resolvePeriod,
} from "./period";
import { PERIOD_PRESETS, previousPeriod, toBusinessDay } from "@mtm/domain";

/**
 * The window a report answers for.
 *
 * Every case here is a way somebody arrives with a URL that is not quite
 * right — a bookmark from last month, a hand-edited date, a link forwarded by
 * a partner. None of them should produce an error page: a reader who mistyped
 * a date wants figures.
 */

// Wednesday 9 September 2026. The week runs Monday 7 to Sunday 13.
const TODAY = toBusinessDay("2026-09-09");
/** The activity's first day. */
const EARLIEST = toBusinessDay("2026-01-05");
/** A first day long before any period asked for here. */
const ANCIENT = toBusinessDay("2000-01-01");

describe("presetRange", () => {
  it("starts the week on Monday, whatever days the fleet works", () => {
    expect(presetRange("week", TODAY, EARLIEST)).toEqual({ from: "2026-09-07", to: TODAY });
  });

  it("starts the month on the first", () => {
    expect(presetRange("month", TODAY, EARLIEST)).toEqual({ from: "2026-09-01", to: TODAY });
  });

  it("covers twelve weeks for a quarter", () => {
    expect(presetRange("quarter", TODAY, EARLIEST)).toEqual({ from: "2026-06-18", to: TODAY });
  });

  it("runs from the activity's first day, however long ago", () => {
    expect(presetRange("all", TODAY, EARLIEST)).toEqual({ from: EARLIEST, to: TODAY });
    const ancient = toBusinessDay("2020-01-01");
    expect(presetRange("all", TODAY, ancient)).toEqual({ from: ancient, to: TODAY });
  });

  it("starts no earlier than the activity, and leaves a window wholly before it alone", () => {
    const start = toBusinessDay("2026-08-20");
    expect(presetRange("month", TODAY, start)).toEqual({ from: "2026-09-01", to: TODAY });
    expect(presetRange("quarter", TODAY, start)).toEqual({ from: start, to: TODAY });
    // Last month began before the activity and ended after it: from its first day.
    expect(presetRange("lastMonth", TODAY, start)).toEqual({ from: start, to: "2026-08-31" });
    // Wholly before it: nothing is in it, and the window says so as it is.
    expect(presetRange("lastMonth", TODAY, toBusinessDay("2026-09-02"))).toEqual({
      from: "2026-08-01",
      to: "2026-08-31",
    });
  });
});

describe("resolvePeriod", () => {
  it("defaults to the month when nothing is asked for", () => {
    expect(resolvePeriod({}, TODAY, EARLIEST)).toEqual({
      from: "2026-09-01",
      to: TODAY,
      preset: "month",
    });
  });

  it("honours a caller's own default", () => {
    expect(resolvePeriod({}, TODAY, EARLIEST, "quarter").preset).toBe("quarter");
  });

  it("takes an explicit range over a preset", () => {
    expect(
      resolvePeriod({ period: "week", from: "2026-08-01", to: "2026-08-31" }, TODAY, ANCIENT),
    ).toEqual({ from: "2026-08-01", to: "2026-08-31", preset: "custom" });
  });

  it("clamps a range that runs past today", () => {
    // Nothing is recorded ahead of the fleet's own calendar, so a report that
    // claims to cover next week is claiming to cover nothing.
    expect(resolvePeriod({ from: "2026-09-01", to: "2099-01-01" }, TODAY, ANCIENT)).toEqual({
      from: "2026-09-01",
      to: TODAY,
      preset: "custom",
    });
  });

  it("ignores a range that starts after today, rather than turning it inside out", () => {
    const resolved = resolvePeriod({ from: "2099-01-01", to: "2099-01-31" }, TODAY, EARLIEST);
    expect(resolved.preset).toBe("month");
    expect(resolved.from <= resolved.to).toBe(true);
  });

  it("starts a hand-edited range no earlier than the activity, with no cap on its length", () => {
    expect(resolvePeriod({ from: "2020-01-01", to: TODAY }, TODAY, EARLIEST)).toEqual({
      from: EARLIEST,
      to: TODAY,
      preset: "custom",
    });
    expect(resolvePeriod({ from: "2001-01-01", to: TODAY }, TODAY, ANCIENT)).toEqual({
      from: "2001-01-01",
      to: TODAY,
      preset: "custom",
    });
  });

  it("ignores a range whose end precedes its start", () => {
    const resolved = resolvePeriod({ from: "2026-09-30", to: "2026-09-01" }, TODAY, EARLIEST);
    expect(resolved.preset).toBe("month");
  });

  it("ignores a half-given range", () => {
    expect(resolvePeriod({ from: "2026-09-01" }, TODAY, EARLIEST).preset).toBe("month");
    expect(resolvePeriod({ to: "2026-09-30" }, TODAY, EARLIEST).preset).toBe("month");
  });

  it("ignores a date that is not one", () => {
    const slashed = resolvePeriod({ from: "01/09/2026", to: "30/09/2026" }, TODAY, EARLIEST);
    expect(slashed.preset).toBe("month");
    const impossible = resolvePeriod({ from: "2026-02-30", to: "2026-03-01" }, TODAY, EARLIEST);
    expect(impossible.preset).toBe("month");
  });

  it("ignores a preset it does not have", () => {
    expect(resolvePeriod({ period: "forever" }, TODAY, EARLIEST).preset).toBe("month");
  });

  it("reads the first value when a parameter is repeated", () => {
    expect(resolvePeriod({ period: ["week", "month"] }, TODAY, EARLIEST).preset).toBe("week");
  });

  it("runs since the start from the activity's first day", () => {
    expect(resolvePeriod({ period: "all" }, TODAY, EARLIEST)).toEqual({
      from: EARLIEST,
      to: TODAY,
      preset: "all",
    });
  });

  it("offers last month as a whole month", () => {
    expect(resolvePeriod({ period: "lastMonth" }, TODAY, EARLIEST)).toEqual({
      from: "2026-08-01",
      to: "2026-08-31",
      preset: "lastMonth",
    });
    expect(presetRange("lastMonth", toBusinessDay("2026-03-01"), ANCIENT)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });
});

describe("comparedWithKey", () => {
  // One sentence for four comparisons read as the same comparison: this month
  // so far "against the previous period" was understood as against the whole
  // of last month. Each shape names what it is set against.
  it("names the same days of last week and of last month", () => {
    expect(comparedWithKey({ from: toBusinessDay("2026-09-07"), to: TODAY, preset: "week" })).toBe(
      COMPARED_WITH_KEYS.week,
    );
    expect(comparedWithKey({ from: toBusinessDay("2026-09-01"), to: TODAY, preset: "month" })).toBe(
      COMPARED_WITH_KEYS.month,
    );
  });

  it("names the month before for last month", () => {
    expect(
      comparedWithKey({
        from: toBusinessDay("2026-08-01"),
        to: toBusinessDay("2026-08-31"),
        preset: "lastMonth",
      }),
    ).toBe(COMPARED_WITH_KEYS.lastMonth);
  });

  it("counts the days before for any other window", () => {
    expect(
      comparedWithKey({ from: toBusinessDay("2026-06-18"), to: TODAY, preset: "quarter" }),
    ).toBe(COMPARED_WITH_KEYS.window);
    expect(
      comparedWithKey({
        from: toBusinessDay("2026-08-10"),
        to: toBusinessDay("2026-08-16"),
        preset: "custom",
      }),
    ).toBe(COMPARED_WITH_KEYS.window);
  });

  it("has no wording where there is no comparison", () => {
    // The two answers agree: a period with nothing before it has no sentence.
    const since = { from: EARLIEST, to: TODAY, preset: "all" } as const;
    expect(comparedWithKey(since)).toBeNull();
    expect(previousPeriod(since)).toBeNull();
  });

  it("words every preset that has a previous period", () => {
    for (const preset of PERIOD_PRESETS) {
      const period = resolvePeriod({ period: preset }, TODAY, EARLIEST);
      expect(comparedWithKey(period) === null).toBe(previousPeriod(period) === null);
    }
  });
});

describe("periodQuery", () => {
  // The pair is only worth having if it round-trips: what a link writes into
  // the URL is what the next page reads back out of it.
  it("writes back every preset the way resolvePeriod reads it", () => {
    for (const preset of PERIOD_PRESETS) {
      const period = resolvePeriod({ period: preset }, TODAY, EARLIEST);
      expect(resolvePeriod(periodQuery(period), TODAY, EARLIEST)).toEqual(period);
    }
  });

  it("writes back a custom range by its ends", () => {
    const period = resolvePeriod({ from: "2026-08-01", to: "2026-08-31" }, TODAY, EARLIEST);
    expect(periodQuery(period)).toEqual({ from: "2026-08-01", to: "2026-08-31" });
    expect(resolvePeriod(periodQuery(period), TODAY, EARLIEST)).toEqual(period);
  });

  it("never names a preset and a range at once", () => {
    expect(
      periodQuery({
        from: toBusinessDay("2026-08-01"),
        to: toBusinessDay("2026-08-31"),
        preset: "custom",
      }),
    ).toEqual({
      from: "2026-08-01",
      to: "2026-08-31",
    });
    expect(periodQuery({ from: toBusinessDay("2026-09-07"), to: TODAY, preset: "week" })).toEqual({
      period: "week",
    });
  });
});

describe("monthQuery", () => {
  const today = toBusinessDay("2026-09-27");
  it("names this month and the one before by their presets", () => {
    expect(monthQuery(toBusinessDay("2026-09-01"), today)).toEqual({ period: "month" });
    expect(monthQuery(toBusinessDay("2026-08-01"), today)).toEqual({ period: "lastMonth" });
  });
  it("names an older month by its days", () => {
    expect(monthQuery(toBusinessDay("2026-02-01"), today)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });
});
