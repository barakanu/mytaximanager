import { describe, expect, it } from "vitest";
import { changeAgainst, percentageOf } from "./ratio";

describe("percentageOf", () => {
  it("computes a percentage and leaves the rounding to whoever prints it", () => {
    expect(percentageOf(70_000, 125_000)).toBe(56);
    expect(percentageOf(1, 3)).toBeCloseTo(100 / 3, 10);
  });

  it("returns null rather than dividing by zero", () => {
    expect(percentageOf(10, 0)).toBeNull();
  });
});

describe("changeAgainst", () => {
  it("reads as a percentage when there was something to divide by", () => {
    expect(changeAgainst(12_000, 10_000)).toEqual({ as: "percent", percent: 20 });
    expect(changeAgainst(10_000, 10_000)).toEqual({ as: "percent", percent: 0 });
  });

  it("reads as the difference when there was not", () => {
    expect(changeAgainst(5000, 0)).toEqual({ as: "difference", minorUnits: 5000 });
    expect(changeAgainst(5000, -1000)).toEqual({ as: "difference", minorUnits: 6000 });
  });

  // The week the fleet started brought in 500; the week after, 10 000. That is
  // not a rise of 1 900 %, a figure about nothing: it is 9 500 more.
  it("reads as the difference against a base under a tenth of the figure", () => {
    expect(changeAgainst(10_000, 500)).toEqual({ as: "difference", minorUnits: 9_500 });
    expect(changeAgainst(10_000, 999)).toEqual({ as: "difference", minorUnits: 9_001 });
  });

  it("still reads as a percentage against a base of exactly a tenth", () => {
    expect(changeAgainst(10_000, 1_000)).toEqual({ as: "percent", percent: 900 });
  });

  it("reads a fall as a percentage however far it fell", () => {
    // The base was the larger figure, so there was something to divide by.
    expect(changeAgainst(0, 10_000)).toEqual({ as: "percent", percent: -100 });
    expect(changeAgainst(500, 10_000)).toEqual({ as: "percent", percent: -95 });
  });

  // A week that went from a loss to a profit improved by an amount of money,
  // not by a percentage anybody can read, however large the base was.
  it("keeps a figure that can cross zero in money", () => {
    expect(changeAgainst(1000, 4000, { crossesZero: true })).toEqual({
      as: "difference",
      minorUnits: -3000,
    });
  });
});
