import { describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { DATE_TIME_FORMATS, createTranslator } from "@mtm/platform/i18n";
import {
  TREND_LABEL_FORMAT,
  TREND_WORDING,
  isTrendEmpty,
  trendLabeller,
  trendPoints,
} from "./trend-points";

type Locale = "fr" | "en";

/** The `performance` namespace of a catalogue, asked by full key as a page's `t` is. */
async function performanceIn(locale: Locale) {
  const t = await createTranslator(locale, "performance");
  return (key: `performance.${Parameters<typeof t>[0]}`, values?: Parameters<typeof t>[1]) =>
    t(key.slice("performance.".length) as Parameters<typeof t>[0], values);
}

// What the pages do, minus the React tree: a unit picks a format name, the
// shared table says what that name is written like, and a quarter is named by
// the catalogue.
async function labellerIn(locale: Locale) {
  return trendLabeller(
    (day, name) =>
      new Intl.DateTimeFormat(locale, DATE_TIME_FORMATS[name]).format(businessDayToDate(day)),
    await performanceIn(locale),
  );
}

const point = (start: string, actual = 100, target = 120) => ({
  start: toBusinessDay(start),
  actual,
  target,
});

describe("trendPoints", () => {
  it("names a week by the day it starts on", async () => {
    const points = trendPoints(
      { granularity: "week", points: [point("2026-01-05"), point("2026-01-12")] },
      await labellerIn("fr"),
    );
    expect(points).toEqual([
      { start: "2026-01-05", label: "5 janv.", actual: 100, target: 120 },
      { start: "2026-01-12", label: "12 janv.", actual: 100, target: 120 },
    ]);
  });

  it("names a month by its month and year", async () => {
    const points = trendPoints(
      { granularity: "month", points: [point("2026-01-01", 400, 480), point("2026-02-01")] },
      await labellerIn("fr"),
    );
    expect(points.map((bar) => bar.label)).toEqual(["janv. 26", "févr. 26"]);
    expect(points[0]).toMatchObject({ start: "2026-01-01", actual: 400, target: 480 });
  });

  it("names a quarter the way each language writes one", async () => {
    const trend = {
      granularity: "quarter",
      points: [point("2025-10-01"), point("2026-01-01"), point("2026-07-01")],
    } as const;
    expect(trendPoints(trend, await labellerIn("fr")).map((bar) => bar.label)).toEqual([
      "T4 2025",
      "T1 2026",
      "T3 2026",
    ]);
    expect(trendPoints(trend, await labellerIn("en")).map((bar) => bar.label)).toEqual([
      "Q4 2025",
      "Q1 2026",
      "Q3 2026",
    ]);
  });

  it("names a year by its number, with no separator in it", async () => {
    const points = trendPoints(
      { granularity: "year", points: [point("2019-01-01"), point("2026-01-01")] },
      await labellerIn("fr"),
    );
    expect(points.map((bar) => bar.label)).toEqual(["2019", "2026"]);
  });
});

describe("the wording of a trend", () => {
  it("has a title and a column heading for every unit, in both catalogues", async () => {
    for (const locale of ["fr", "en"] as const) {
      const t = await performanceIn(locale);
      const worded = Object.values(TREND_WORDING).flatMap(({ title, column }) => [
        t(title),
        t(column),
      ]);
      expect(new Set(worded).size).toBe(8);
    }
    expect(Object.keys(TREND_LABEL_FORMAT)).toEqual(["week", "month", "year"]);
  });
});

describe("isTrendEmpty", () => {
  it("is empty with no point, and with every point at zero against zero", () => {
    expect(isTrendEmpty([])).toBe(true);
    expect(
      isTrendEmpty([
        { actual: 0, target: 0 },
        { actual: 0, target: 0 },
      ]),
    ).toBe(true);
  });

  it("is a chart as soon as anything was due or collected", () => {
    // Nothing collected of what was due is a reading, not an absence.
    expect(isTrendEmpty([{ actual: 0, target: 6000 }])).toBe(false);
    // Cash on a day nothing was due is one too.
    expect(isTrendEmpty([{ actual: 2000, target: 0 }])).toBe(false);
  });
});
