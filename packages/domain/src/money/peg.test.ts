import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS, type FixedRate } from "../operating-terms";
import { refusal } from "../test/refusal";
import {
  amountsAgreeAtPeg,
  foreignToOperating,
  operatingToForeign,
  pegDriftBound,
  rateText,
  readRateInput,
  scaledPeg,
} from "./peg";

/** The CFA franc's peg to the euro: fixed by agreement, not by a market. */
const CFA_TO_EURO = EXAMPLE_TERMS.pegged.fixedRate;

describe("a peg typed into Settings", () => {
  it("reads into whole millionths without a float", () => {
    expect(readRateInput("655.957")).toBe(655_957_000);
    expect(readRateInput("655,957")).toBe(655_957_000);
    expect(readRateInput(" 1 000.5 ")).toBe(1_000_500_000);
    expect(readRateInput("0.000001")).toBe(1);
  });

  it("refuses what is not a positive rate with six decimals at most", () => {
    for (const typed of ["", "0", "-1", "1.2345678", "1e3", "abc", "1.2.3"]) {
      expect(readRateInput(typed)).toBeNull();
    }
  });

  it("is written back as the digits it was read from", () => {
    expect(rateText(655_957_000)).toBe("655.957");
    expect(rateText(2_000_000)).toBe("2");
    expect(rateText(1)).toBe("0.000001");
    expect(readRateInput(rateText(655_957_000))).toBe(655_957_000);
  });

  it("is stored as the integer the terms hold", () => {
    expect(
      scaledPeg({ foreignCode: "EUR", foreignMinorUnitExponent: 2, scaledRate: 655_957_000 }),
    ).toBe(655_957_000n);
  });
});

describe("conversion at the peg", () => {
  it("turns a euro debit into the francs received", () => {
    // 182.94 € × 655.957 = 120 001.13 F, half-up to the franc.
    expect(foreignToOperating(18_294, CFA_TO_EURO)).toBe(120_001);
    expect(foreignToOperating(45_735, CFA_TO_EURO)).toBe(300_002);
    expect(foreignToOperating(108_544, CFA_TO_EURO)).toBe(712_002);
  });

  it("recovers the euro debit from the francs received", () => {
    expect(operatingToForeign(120_001, CFA_TO_EURO)).toBe(18_294);
    expect(operatingToForeign(300_002, CFA_TO_EURO)).toBe(45_735);
  });

  it("round-trips from euros without loss", () => {
    // A franc is worth about 0.15 cent, so the franc is the finer unit and this
    // direction is exact.
    for (const cents of [18_294, 45_735, 108_544, 86_200]) {
      expect(operatingToForeign(foreignToOperating(cents, CFA_TO_EURO), CFA_TO_EURO)).toBe(cents);
    }
  });

  it("bounds the drift in the coarser direction", () => {
    // Rounding to the cent costs at most half a cent, about 3.3 francs. That is
    // an arithmetic limit, not a defect — and the reason a franc amount is never
    // recomputed from its euro counterpart.
    for (const francs of [1000, 120_000, 300_002, 565_435, 2_537_513]) {
      const returned = foreignToOperating(operatingToForeign(francs, CFA_TO_EURO), CFA_TO_EURO);
      expect(Math.abs(returned - francs)).toBeLessThanOrEqual(pegDriftBound(CFA_TO_EURO));
    }
  });

  it("handles zero and stays symmetric on negatives", () => {
    expect(foreignToOperating(0, CFA_TO_EURO)).toBe(0);
    expect(operatingToForeign(0, CFA_TO_EURO)).toBe(0);
    expect(foreignToOperating(-18_294, CFA_TO_EURO)).toBe(-foreignToOperating(18_294, CFA_TO_EURO));
  });

  it("works for a peg with a subunit on both sides", () => {
    // Not a real peg, but the arithmetic must not assume the operating currency
    // is the one without decimals.
    const pegged: FixedRate = {
      foreignCode: "EUR",
      scaledRate: 200_000_000,
      foreignMinorUnitExponent: 2,
    };
    // 10.00 EUR at 200 minor units per euro = 2000 minor units.
    expect(foreignToOperating(1000, pegged)).toBe(2000);
    expect(operatingToForeign(2000, pegged)).toBe(1000);
  });

  it("refuses a fractional minor unit on either side", () => {
    expect(() => foreignToOperating(100.5, CFA_TO_EURO)).toThrow(
      refusal("validation.amountInteger"),
    );
    expect(() => operatingToForeign(100.5, CFA_TO_EURO)).toThrow(
      refusal("validation.amountInteger"),
    );
  });

  it("says two amounts agree when they name the same transfer", () => {
    expect(amountsAgreeAtPeg(18_294, 120_001, CFA_TO_EURO)).toBe(true);
    expect(amountsAgreeAtPeg(18_294, 120_010, CFA_TO_EURO)).toBe(false);
  });
});
