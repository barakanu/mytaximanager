import { describe, expect, it } from "vitest";
import { addDays, dayCount } from "./arithmetic";
import { toBusinessDay } from "./business-day";
import { MOST_TREND_BARS, quarterOf, trendBuckets } from "./trend";

const day = toBusinessDay;

describe("trendBuckets", () => {
  it("reads a short period week by week, the first and the last clipped to it", () => {
    // Wednesday 2 to Tuesday 15 September 2026: three weeks, two of them partial.
    const { granularity, buckets } = trendBuckets(day("2026-09-02"), day("2026-09-15"));
    expect(granularity).toBe("week");
    expect(buckets).toEqual([
      { start: "2026-08-31", from: "2026-09-02", to: "2026-09-06" },
      { start: "2026-09-07", from: "2026-09-07", to: "2026-09-13" },
      { start: "2026-09-14", from: "2026-09-14", to: "2026-09-15" },
    ]);
  });

  it("keeps to weeks while they fit, and turns to months at one more", () => {
    const monday = day("2026-01-05");
    const fits = trendBuckets(monday, addDays(monday, MOST_TREND_BARS.week * 7 - 1));
    expect(fits.granularity).toBe("week");
    expect(fits.buckets).toHaveLength(MOST_TREND_BARS.week);

    const over = trendBuckets(monday, addDays(monday, MOST_TREND_BARS.week * 7));
    expect(over.granularity).toBe("month");
    expect(over.buckets.map((bucket) => bucket.start)).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
      "2026-04-01",
    ]);
    // January is read from the day the period starts, April to the day it ends.
    expect(over.buckets[0]).toMatchObject({ from: "2026-01-05", to: "2026-01-31" });
    expect(over.buckets.at(-1)).toMatchObject({ from: "2026-04-01", to: "2026-04-27" });
  });

  it("reads two years month by month, and a day more quarter by quarter", () => {
    const twoYears = trendBuckets(day("2025-01-01"), day("2026-12-31"));
    expect(twoYears.granularity).toBe("month");
    expect(twoYears.buckets).toHaveLength(MOST_TREND_BARS.month);

    const { granularity, buckets } = trendBuckets(day("2025-01-01"), day("2027-01-01"));
    expect(granularity).toBe("quarter");
    expect(buckets).toHaveLength(9);
    expect(buckets[0]).toEqual({ start: "2025-01-01", from: "2025-01-01", to: "2025-03-31" });
    expect(buckets.at(-1)).toEqual({ start: "2027-01-01", from: "2027-01-01", to: "2027-01-01" });
  });

  it("reads six years quarter by quarter, and past them year by year", () => {
    const sixYears = trendBuckets(day("2021-01-01"), day("2026-12-31"));
    expect(sixYears.granularity).toBe("quarter");
    expect(sixYears.buckets).toHaveLength(MOST_TREND_BARS.quarter);

    // A fleet that began in mid-November 2020, read on 2 October 2026.
    const { granularity, buckets } = trendBuckets(day("2020-11-16"), day("2026-10-02"));
    expect(granularity).toBe("year");
    expect(buckets.map((bucket) => bucket.start)).toEqual([
      "2020-01-01",
      "2021-01-01",
      "2022-01-01",
      "2023-01-01",
      "2024-01-01",
      "2025-01-01",
      "2026-01-01",
    ]);
    expect(buckets[0]).toMatchObject({ from: "2020-11-16", to: "2020-12-31" });
    expect(buckets.at(-1)).toMatchObject({ from: "2026-01-01", to: "2026-10-02" });
  });

  it.each([
    ["a week", "2026-09-07", "2026-09-13"],
    ["five months", "2026-05-03", "2026-10-02"],
    ["three years", "2023-10-03", "2026-10-02"],
    ["a decade", "2016-10-02", "2026-10-02"],
  ])("covers every day of %s once, whatever the unit", (_name, from, to) => {
    const { buckets } = trendBuckets(day(from), day(to));
    expect(buckets[0]?.from).toBe(from);
    expect(buckets.at(-1)?.to).toBe(to);
    buckets.slice(1).forEach((bucket, index) => {
      expect(bucket.from).toBe(addDays(buckets[index]!.to, 1));
    });
    const days = buckets.reduce((total, bucket) => total + dayCount(bucket.from, bucket.to) + 1, 0);
    expect(days).toBe(dayCount(day(from), day(to)) + 1);
  });

  it("has one bar for a single day, and none for a period that ends before it starts", () => {
    expect(trendBuckets(day("2026-09-09"), day("2026-09-09"))).toEqual({
      granularity: "week",
      buckets: [{ start: "2026-09-07", from: "2026-09-09", to: "2026-09-09" }],
    });
    expect(trendBuckets(day("2026-09-10"), day("2026-09-09"))).toEqual({
      granularity: "week",
      buckets: [],
    });
  });
});

describe("quarterOf", () => {
  it("names the quarter a day falls in", () => {
    expect(quarterOf(day("2026-01-01"))).toBe(1);
    expect(quarterOf(day("2026-03-31"))).toBe(1);
    expect(quarterOf(day("2026-04-01"))).toBe(2);
    expect(quarterOf(day("2026-09-30"))).toBe(3);
    expect(quarterOf(day("2026-12-31"))).toBe(4);
  });
});
