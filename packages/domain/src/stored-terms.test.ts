import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS } from "./operating-terms";
import { OPERATION } from "./operation";
import { termsFromStorage, toStoredOperatingTerms } from "./stored-terms";

describe("stored operating terms", () => {
  it("stores the peg as the integer the terms hold, so it cannot drift", () => {
    // 655.957 is not representable exactly in binary floating point. Held as a
    // whole number of millionths from the terms to the column, it reads the
    // same today and in five years.
    const stored = toStoredOperatingTerms(EXAMPLE_TERMS.pegged);
    expect(stored.pegScaled).toBe(655_957_000n);
    expect(typeof stored.pegScaled).toBe("bigint");
  });

  it("leaves the peg columns empty when there is no fixed rate", () => {
    const stored = toStoredOperatingTerms(EXAMPLE_TERMS.osaka);
    expect(stored.foreignCurrencyCode).toBeNull();
    expect(stored.pegScaled).toBeNull();
  });
});

describe("runtime terms from storage", () => {
  it("takes the zone, the currency, the peg and the defaults from the row", () => {
    const terms = termsFromStorage({
      ...toStoredOperatingTerms(EXAMPLE_TERMS.saoPaulo),
      defaultDailyTarget: 9_000,
      defaultMaintenanceShare: 500,
    });
    expect(terms.timeZone).toBe("America/Sao_Paulo");
    expect(terms.currency).toEqual({ code: "BRL", minorUnitExponent: 2 });
    expect(terms.fixedRate).toBeUndefined();
    // The seed's week stays behind: at runtime the week is the stored one.
    expect("workingDays" in terms).toBe(false);
    expect(terms.defaultDailyTarget).toBe(9_000);
    expect(terms.defaultMaintenanceShare).toBe(500);
  });

  it("reads a stored peg back as the rate it was written from", () => {
    const terms = termsFromStorage(toStoredOperatingTerms(EXAMPLE_TERMS.pegged));
    expect(terms.fixedRate).toEqual(EXAMPLE_TERMS.pegged.fixedRate);
  });

  it("refuses a row no fleet could run on", () => {
    expect(() =>
      termsFromStorage({ ...toStoredOperatingTerms(OPERATION), timeZone: "Mars/Olympus" }),
    ).toThrow(/Unknown time zone/);
  });
});
