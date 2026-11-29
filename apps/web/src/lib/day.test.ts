import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { DATE_TIME_FORMATS } from "@mtm/platform/i18n";
import { formatDay, sameYear } from "./day";

/**
 * A formatter as next-intl builds one from the catalogue's formats, in a zone
 * eleven hours behind UTC: read there, a UTC midnight is still the day before.
 */
const format = {
  dateTime: (value: Date, name: keyof typeof DATE_TIME_FORMATS) =>
    new Intl.DateTimeFormat("en", {
      timeZone: "Pacific/Pago_Pago",
      ...DATE_TIME_FORMATS[name],
    }).format(value),
};

describe("formatDay", () => {
  it("prints the day itself, whatever the zone the formatter was built in", () => {
    expect(formatDay(format, toBusinessDay("2026-09-07"), "dayNumeric")).toBe("09/07/26");
    expect(formatDay(format, toBusinessDay("2026-01-01"), "monthLong")).toBe("January 2026");
  });
});

describe("sameYear", () => {
  it("tells a day of the current year from one of another", () => {
    expect(sameYear(toBusinessDay("2026-01-01"), toBusinessDay("2026-12-31"))).toBe(true);
    expect(sameYear(toBusinessDay("2025-12-31"), toBusinessDay("2026-01-01"))).toBe(false);
  });
});
