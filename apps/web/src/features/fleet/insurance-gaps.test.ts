import { describe, expect, it } from "vitest";
import { insuranceGaps } from "./insurance-gaps";

describe("insuranceGaps", () => {
  it("names every missing part, and nothing that was recorded", () => {
    expect(insuranceGaps(null, false)).toEqual(["start", "end", "payment"]);
    expect(insuranceGaps({ issuedOn: null, expiresOn: "2026-12-31" }, true)).toEqual(["start"]);
    expect(insuranceGaps({ issuedOn: "2026-10-06", expiresOn: "2027-10-05" }, true)).toEqual([]);
    expect(insuranceGaps({ issuedOn: "2026-06-01", expiresOn: "2026-12-31" }, false)).toEqual([
      "payment",
    ]);
  });
});
