import { describe, expect, it } from "vitest";
import { paperDateGaps } from "./paper-date-gaps";

describe("paperDateGaps", () => {
  it("names every missing date, and nothing that was recorded", () => {
    expect(paperDateGaps(null)).toEqual(["start", "end"]);
    expect(paperDateGaps({ issuedOn: null, expiresOn: "2026-12-31" })).toEqual(["start"]);
    expect(paperDateGaps({ issuedOn: "2026-10-06", expiresOn: null })).toEqual(["end"]);
    expect(paperDateGaps({ issuedOn: "2026-10-06", expiresOn: "2027-10-05" })).toEqual([]);
  });
});
