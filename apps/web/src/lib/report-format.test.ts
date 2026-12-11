import { describe, expect, it } from "vitest";
import { OPERATION } from "@mtm/domain";
import { reportFormatter } from "./report-format";

/** `format.number` as next-intl provides it, on the request's locale. */
function formatterFor(locale: string) {
  return reportFormatter({
    locale,
    currency: OPERATION.currency,
    format: {
      number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    },
    t: (_key, { value }) => `${value} %`,
  });
}

describe("reportFormatter", () => {
  const report = formatterFor("fr");

  it("prints an amount compact, exact and signed from one set of terms", () => {
    expect(report.compact(1_208_000)).toMatch(/1,2\s?M/);
    expect(report.exact(1_208_000)).toContain("1");
    expect(report.exact(1_208_000)).toContain("208");
    expect(report.signed(12_000)).toMatch(/^\+/);
    expect(report.signed(-12_000)).toMatch(/^\u2212/);
    // The figure alone, for a section that names its currency once.
    expect(report.figure(1_208_000)).toMatch(/^1\s?208\s?000$/);
  });

  it("prints a percentage with at most one decimal, signed on request", () => {
    expect(report.percent(96.123)).toBe("96,1 %");
    expect(report.signedPercent(3.25)).toBe("+3,3 %");
    expect(report.signedPercent(0)).toBe("0 %");
    // The minus sign, as the amounts beside it write it: never a hyphen.
    expect(report.signedPercent(-61)).toBe("\u221261 %");
    expect(report.percent(-1.5)).toBe("\u22121,5 %");
  });

  it("says nothing about a change with nothing to compare to", () => {
    expect(report.change(10_000, undefined)).toBeUndefined();
    expect(report.change(10_000, null)).toBeUndefined();
  });

  it("gives a change as a percentage, or in money where a percentage would lie", () => {
    expect(report.change(11_000, 10_000)).toBe("+10 %");
    // From nothing to something: no percentage exists, the difference does.
    expect(report.change(5_000, 0)).toMatch(/^\+5/);
    // A result that crossed zero is compared in money, exact like the amounts
    // of the sum it stands beside.
    const crossed = report.change(-2_000, 3_000, { crossesZero: true });
    expect(crossed).toMatch(/^\u22125\D?000/);
    expect(crossed).not.toMatch(/k/);
  });

  it("follows the locale it was built for", () => {
    const english = formatterFor("en");
    expect(english.percent(96.123)).toBe("96.1 %");
  });
});
