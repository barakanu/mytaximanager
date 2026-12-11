import { describe, expect, it } from "vitest";
import { cashCountBreaches, cashCountVariance } from "./cash-count";

describe("cashCountVariance", () => {
  it("is what the drawer held beyond the books", () => {
    expect(cashCountVariance(8_000, 10_000)).toBe(-2_000);
    expect(cashCountVariance(10_000, 10_000)).toBe(0);
    expect(cashCountVariance(12_000, 10_000)).toBe(2_000);
  });

  it("counts an empty drawer against a balance the books still hold", () => {
    expect(cashCountVariance(0, 500)).toBe(-500);
  });
});

describe("cashCountBreaches", () => {
  it("asks why when the drawer and the books disagree", () => {
    expect(cashCountBreaches({ counted: 8_000, bookBalance: 10_000, note: null })).toEqual([
      expect.objectContaining({ field: "note", messageKey: "validation.cashCountReason" }),
    ]);
    expect(cashCountBreaches({ counted: 8_000, bookBalance: 10_000, note: "   " })).toEqual([
      expect.objectContaining({ field: "note" }),
    ]);
  });

  it("accepts a reason, and a match that needs none", () => {
    expect(
      cashCountBreaches({ counted: 8_000, bookBalance: 10_000, note: "a note short" }),
    ).toEqual([]);
    expect(cashCountBreaches({ counted: 10_000, bookBalance: 10_000, note: null })).toEqual([]);
  });
});
