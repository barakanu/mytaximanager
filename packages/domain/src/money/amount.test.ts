import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS } from "../operating-terms";
import { refusal } from "../test/refusal";
import { assertAmount, fromMajorDigits, toMajorString, toMajorUnits } from "./amount";

describe("assertAmount", () => {
  it("accepts a non-negative whole number of minor units", () => {
    expect(assertAmount(0)).toBe(0);
    expect(assertAmount(6000)).toBe(6000);
  });

  it("rejects a fraction, whatever the currency", () => {
    // A fractional minor unit cannot exist: there is no half-centavo and no
    // half-franc, so this is always a bug rather than a rounding choice.
    expect(() => assertAmount(6000.5)).toThrow(refusal("validation.amountInteger"));
  });

  it("rejects a negative amount: money going out is an expense", () => {
    expect(() => assertAmount(-1)).toThrow(refusal("validation.amountNonNegative"));
  });

  it("rejects NaN, infinity and an implausible figure", () => {
    expect(() => assertAmount(Number.NaN)).toThrow(refusal("validation.amountInteger"));
    expect(() => assertAmount(Number.POSITIVE_INFINITY)).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => assertAmount(2_000_000_000)).toThrow(refusal("validation.amountTooLarge"));
  });

  it("refuses zero as well where a movement is asked for", () => {
    expect(assertAmount(1, "A sale", { positive: true })).toBe(1);
    expect(() => assertAmount(0, "A sale", { positive: true })).toThrow(
      refusal("validation.amountPositive"),
    );
    expect(() => assertAmount(-5, "A sale", { positive: true })).toThrow(
      refusal("validation.amountPositive"),
    );
  });

  it("takes a signed figure of any size, and still no fraction", () => {
    expect(assertAmount(-4250, "A line", { signed: true })).toBe(-4250);
    expect(assertAmount(5_000_000_000, "A total", { signed: true })).toBe(5_000_000_000);
    expect(() => assertAmount(-0.5, "A line", { signed: true })).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => assertAmount(2 ** 53, "A total", { signed: true })).toThrow(
      refusal("validation.amountInteger"),
    );
  });
});

describe("minor units and major units", () => {
  it("leaves a currency with no subunit untouched", () => {
    // The CFA franc and the yen have no subunit in circulation.
    expect(toMajorUnits(6000, EXAMPLE_TERMS.pegged.currency)).toBe(6000);
    expect(toMajorUnits(8000, EXAMPLE_TERMS.osaka.currency)).toBe(8000);
  });

  it("divides a currency that has one", () => {
    expect(toMajorUnits(8000, EXAMPLE_TERMS.saoPaulo.currency)).toBe(80);
    expect(toMajorUnits(108_544, EXAMPLE_TERMS.marseille.currency)).toBe(1085.44);
  });

  it("stores a typed decimal from its digits, without multiplying a float", () => {
    expect(fromMajorDigits("4.35", EXAMPLE_TERMS.saoPaulo.currency)).toBe(435);
    expect(fromMajorDigits("80.50", EXAMPLE_TERMS.saoPaulo.currency)).toBe(8050);
    expect(fromMajorDigits("0.29", EXAMPLE_TERMS.saoPaulo.currency)).toBe(29);
    expect(fromMajorDigits("80", EXAMPLE_TERMS.saoPaulo.currency)).toBe(8000);
    expect(fromMajorDigits("6000", EXAMPLE_TERMS.pegged.currency)).toBe(6000);
    // Zeroes in front weigh nothing, and a zero has no sign (`toBe` tells -0 from 0).
    expect(fromMajorDigits("007", EXAMPLE_TERMS.pegged.currency)).toBe(7);
    expect(fromMajorDigits("00.05", EXAMPLE_TERMS.saoPaulo.currency)).toBe(5);
    expect(fromMajorDigits("-0", EXAMPLE_TERMS.pegged.currency)).toBe(0);
    expect(fromMajorDigits("-0.00", EXAMPLE_TERMS.saoPaulo.currency)).toBe(0);
    expect(() => fromMajorDigits("80.123", EXAMPLE_TERMS.saoPaulo.currency)).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => fromMajorDigits("-5", EXAMPLE_TERMS.pegged.currency)).toThrow(
      refusal("validation.amountNonNegative"),
    );
    expect(() => fromMajorDigits("", EXAMPLE_TERMS.pegged.currency)).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => fromMajorDigits(".5", EXAMPLE_TERMS.saoPaulo.currency)).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => fromMajorDigits("4.a", EXAMPLE_TERMS.saoPaulo.currency)).toThrow(
      refusal("validation.amountInteger"),
    );
  });
});

describe("toMajorString", () => {
  const WHOLE = { code: "XTS", minorUnitExponent: 0 };
  const EUR = { code: "EUR", minorUnitExponent: 2 };

  it("leaves a currency with no subunit whole", () => {
    expect(toMajorString(6000, WHOLE)).toBe("6000");
    expect(toMajorString(0, WHOLE)).toBe("0");
  });

  it("places the decimal point exactly", () => {
    expect(toMajorString(8100, EUR)).toBe("81.00");
    expect(toMajorString(1, EUR)).toBe("0.01");
    expect(toMajorString(0, EUR)).toBe("0.00");
    expect(toMajorString(99, EUR)).toBe("0.99");
  });

  it("keeps the sign in front", () => {
    expect(toMajorString(-4250, EUR)).toBe("-42.50");
    expect(toMajorString(-1, EUR)).toBe("-0.01");
  });

  it("never produces exponent notation, however small", () => {
    // The reason this exists rather than dividing: 1 / 10 ** 7 prints as 1e-7,
    // and a column of figures nobody can read is a column somebody re-types.
    expect(toMajorString(1, { code: "XXX", minorUnitExponent: 7 })).toBe("0.0000001");
  });

  it("refuses a fractional amount", () => {
    expect(() => toMajorString(1.5, EUR)).toThrow(refusal("validation.amountInteger"));
  });
});
