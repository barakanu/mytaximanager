import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { amount, currency, fraction, locale } from "../test/arbitraries";
import { refusal } from "../test/refusal";
import {
  MAX_PLAUSIBLE_AMOUNT as MAX,
  assertAmount,
  fromMajorDigits,
  toMajorString,
  toMajorUnits,
} from "./amount";
import { formatMoney, formatMoneyRuns } from "./format";
import { readMajorInput } from "./input";
import { changeAgainst, percentageOf } from "./ratio";

/** Money's arithmetic, over every amount rather than the few an example names. */

describe("the amount rule, for every figure", () => {
  it("accepts every whole number of minor units from zero to the ceiling", () => {
    fc.assert(fc.property(amount, (value) => assertAmount(value) === value));
  });

  it("refuses every fraction, however the figure is signed or ruled", () => {
    fc.assert(
      fc.property(fraction, fc.boolean(), fc.boolean(), (value, positive, signed) => {
        expect(() => assertAmount(value, "amount", { positive, signed })).toThrow(
          refusal("validation.amountInteger"),
        );
      }),
    );
  });
});

describe("minor and major units, for every amount", () => {
  it("writes an amount as a decimal that reads back as the same amount", () => {
    fc.assert(
      fc.property(amount, currency, (minorUnits, terms) => {
        const written = toMajorString(minorUnits, terms);
        expect(fromMajorDigits(written, terms)).toBe(minorUnits);
        expect(readMajorInput(written, terms)).toEqual({ ok: true, minorUnits });
        expect(readMajorInput(written.replace(".", ","), terms)).toEqual({ ok: true, minorUnits });
      }),
    );
  });

  it("reads a figure typed with a comma for a decimal mark the same way", () => {
    fc.assert(
      fc.property(amount, currency, (minorUnits, terms) => {
        const typed = toMajorString(minorUnits, terms).replace(".", ",");
        expect(readMajorInput(typed, terms)).toEqual({ ok: true, minorUnits });
      }),
    );
  });

  it("keeps the sign of a signed figure in front, and its digits exact", () => {
    fc.assert(
      fc.property(fc.integer({ min: -(2 ** 40), max: 2 ** 40 }), currency, (minorUnits, terms) => {
        const written = toMajorString(minorUnits, terms);
        expect(written.startsWith("-")).toBe(minorUnits < 0);
        expect(written.replace(/[-.]/g, "").replace(/^0+(?=\d)/, "")).toBe(
          String(Math.abs(minorUnits)),
        );
        expect(written).not.toMatch(/e/i);
      }),
    );
  });

  it("scales to the major unit by the currency's exponent", () => {
    fc.assert(
      fc.property(amount, currency, (minorUnits, terms) => {
        expect(toMajorUnits(minorUnits, terms) * 10 ** terms.minorUnitExponent).toBeCloseTo(
          minorUnits,
          6,
        );
      }),
    );
  });
});

describe("an amount written for a reader, in every language", () => {
  const plainSpaces = (text: string) => text.replace(/\s/g, " ");

  it("breaks into runs that read back as the formatted amount", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -MAX, max: MAX }),
        currency,
        locale,
        fc.record({ compact: fc.boolean(), signed: fc.boolean() }),
        (minorUnits, terms, language, options) => {
          const runs = formatMoneyRuns(minorUnits, terms, language, options);
          const joined = runs.map((run) => `${run.gap ? " " : ""}${run.text}`).join("");
          expect(plainSpaces(joined)).toBe(
            plainSpaces(formatMoney(minorUnits, terms, language, options)),
          );
        },
      ),
    );
  });
});

describe("figures held against each other", () => {
  it("holds a share to the proportion it is, and never divides by zero", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX }),
        fc.integer({ min: 0, max: MAX }),
        (part, whole) => {
          const share = percentageOf(part, whole);
          if (whole === 0) {
            expect(share).toBeNull();
            return;
          }
          // Unrounded: no further from the proportion than the float the
          // division lands on can carry at that size.
          const exact = (part / whole) * 100;
          expect(Math.abs((share ?? Number.NaN) - exact)).toBeLessThanOrEqual(
            Math.abs(exact) * 1e-12,
          );
        },
      ),
    );
  });

  it("says a change in money whenever a percentage would say nothing", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -MAX, max: MAX }),
        fc.integer({ min: -MAX, max: MAX }),
        (now, before) => {
          const change = changeAgainst(now, before);
          if (change.as === "difference") expect(change.minorUnits).toBe(now - before);
          else {
            expect(before).toBeGreaterThan(0);
            expect(before * 10).toBeGreaterThanOrEqual(now);
          }
        },
      ),
    );
  });
});
