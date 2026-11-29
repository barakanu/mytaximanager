import { describe, expect, it } from "vitest";
import { toBusinessDay } from "./calendar/business-day";
import { isArchivedOn, isInService, isOwnedOn } from "./fleet";

const day = toBusinessDay;

describe("isInService", () => {
  it("covers the service window, weekends and its last day included", () => {
    const window = { enteredServiceOn: day("2026-09-08"), leftServiceOn: day("2026-09-12") };
    expect(isInService(window, day("2026-09-07"))).toBe(false);
    expect(isInService(window, day("2026-09-08"))).toBe(true);
    expect(isInService(window, day("2026-09-12"))).toBe(true);
    expect(isInService(window, day("2026-09-13"))).toBe(false);
    expect(isInService({ enteredServiceOn: null, leftServiceOn: null }, day("2026-09-07"))).toBe(
      false,
    );
  });
});

describe("isOwnedOn", () => {
  const sold = { acquiredOn: day("2026-01-05"), leftServiceOn: day("2026-09-12") };

  it("owns a motorcycle from the day it is bought", () => {
    expect(isOwnedOn(sold, day("2026-01-04"))).toBe(false);
    expect(isOwnedOn(sold, day("2026-01-05"))).toBe(true);
    expect(isOwnedOn({ ...sold, leftServiceOn: null }, day("2030-01-01"))).toBe(true);
  });

  it("lets it go at the end of its last day: by then it is the cash of its sale", () => {
    expect(isOwnedOn(sold, day("2026-09-11"))).toBe(true);
    expect(isOwnedOn(sold, day("2026-09-12"))).toBe(false);
  });

  it("agrees with the service window once on the road, but for the last day", () => {
    const motorcycle = { ...sold, enteredServiceOn: day("2026-01-10") };
    for (const on of ["2026-01-10", "2026-05-01", "2026-09-11", "2026-09-13"].map(day)) {
      expect(isOwnedOn(motorcycle, on)).toBe(isInService(motorcycle, on));
    }
    expect(isInService(motorcycle, day("2026-09-12"))).toBe(true);
    expect(isOwnedOn(motorcycle, day("2026-09-12"))).toBe(false);
  });
});

describe("isArchivedOn", () => {
  const on = day("2026-09-10");
  const motorcycle = (
    status: "ACTIVE" | "SOLD",
    leftServiceOn: string | null,
    hasLiveSale = false,
  ) => ({ status, leftServiceOn: leftServiceOn === null ? null : day(leftServiceOn), hasLiveSale });

  it("archives a motorcycle once it has left, not on its last day", () => {
    expect(isArchivedOn(motorcycle("ACTIVE", "2026-09-09"), on)).toBe(true);
    expect(isArchivedOn(motorcycle("ACTIVE", "2026-09-10"), on)).toBe(false);
    expect(isArchivedOn(motorcycle("ACTIVE", null), on)).toBe(false);
  });

  it("keeps a sold motorcycle in view until the price it fetched is recorded", () => {
    expect(isArchivedOn(motorcycle("SOLD", "2026-09-01"), on)).toBe(false);
    expect(isArchivedOn(motorcycle("SOLD", "2026-09-01", true), on)).toBe(true);
  });
});
