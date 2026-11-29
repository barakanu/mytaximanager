import { describe, expect, it } from "vitest";
import { refusal } from "./test/refusal";
import {
  EXAMPLE_TERMS,
  MONDAY_TO_FRIDAY,
  type OperationSeed,
  assertValidOperatingTerms,
  assertValidOperationSeed,
  foreignCurrencyOf,
  maintenanceShareBreaches,
  operatingStructureBreaches,
  withSeedWorkingDays,
} from "./operating-terms";

/** A structural term no screen can correct: the key every unexpected failure shows. */
const MISCONFIGURED = refusal("errors.INTERNAL");

/**
 * A misconfigured fleet should refuse to start rather than produce quiet
 * nonsense for a week, so these are the checks a deployment runs at boot.
 */

const VALID: OperationSeed = EXAMPLE_TERMS.pegged;

describe("the worked examples are all valid", () => {
  for (const [name, terms] of Object.entries(EXAMPLE_TERMS)) {
    it(`${name} describes an operation that can run`, () => {
      expect(() => assertValidOperatingTerms(terms)).not.toThrow();
    });
  }

  it("covers a fleet that keeps no maintenance fund", () => {
    // The second account simply stays empty; nothing else changes.
    expect(EXAMPLE_TERMS.marseille.defaultMaintenanceShare).toBe(0);
    expect(() => assertValidOperatingTerms(EXAMPLE_TERMS.marseille)).not.toThrow();
  });

  it("covers currencies with and without a subunit", () => {
    expect(EXAMPLE_TERMS.pegged.currency.minorUnitExponent).toBe(0);
    expect(EXAMPLE_TERMS.saoPaulo.currency.minorUnitExponent).toBe(2);
  });
});

describe("time zone", () => {
  it("rejects an identifier no runtime knows", () => {
    expect(() => assertValidOperatingTerms({ ...VALID, timeZone: "Mars/Olympus" })).toThrow(
      MISCONFIGURED,
    );
  });

  it("names the expected format so the mistake is fixable", () => {
    expect(() => assertValidOperatingTerms({ ...VALID, timeZone: "GMT+1" })).toThrow(/IANA/);
  });
});

describe("a seed's first week, overridden for a fixture", () => {
  it("is the seed's own when nothing is named", () => {
    expect(withSeedWorkingDays(VALID, undefined)).toBe(VALID);
    expect(withSeedWorkingDays(VALID, "")).toBe(VALID);
  });

  it("takes the weekdays named, and nothing else of the seed changes", () => {
    const everyDay = withSeedWorkingDays(VALID, "0, 1,2,3,4,5,6");
    expect(everyDay.workingDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect({ ...everyDay, workingDays: VALID.workingDays }).toEqual(VALID);
  });

  it("refuses what is not a weekday, and a weekday twice", () => {
    expect(() => withSeedWorkingDays(VALID, "1,7")).toThrow(MISCONFIGURED);
    expect(() => withSeedWorkingDays(VALID, "monday")).toThrow(MISCONFIGURED);
    expect(() => withSeedWorkingDays(VALID, "1,1")).toThrow(/more than once/);
  });
});

describe("the seed's working days", () => {
  it("rejects a week with no working day at all", () => {
    expect(() => assertValidOperationSeed({ ...VALID, workingDays: [] })).toThrow(
      /at least one working day/i,
    );
  });

  it("rejects a day listed twice", () => {
    expect(() => assertValidOperationSeed({ ...VALID, workingDays: [1, 1, 2] })).toThrow(
      /more than once/i,
    );
  });
});

describe("currency", () => {
  it("rejects anything that is not an ISO 4217 code", () => {
    for (const code of ["", "xaf", "FRANC", "X"]) {
      expect(() =>
        assertValidOperatingTerms({ ...VALID, currency: { code, minorUnitExponent: 0 } }),
      ).toThrow(MISCONFIGURED);
    }
  });

  it("rejects a negative or fractional minor unit exponent", () => {
    expect(() =>
      assertValidOperatingTerms({ ...VALID, currency: { code: "EUR", minorUnitExponent: -1 } }),
    ).toThrow(MISCONFIGURED);
  });
});

describe("default terms for a new motorcycle", () => {
  it("rejects a target that is zero or negative", () => {
    expect(() => assertValidOperatingTerms({ ...VALID, defaultDailyTarget: 0 })).toThrow(
      refusal("validation.amountPositive"),
    );
  });

  it("rejects a maintenance share that would swallow the whole day", () => {
    expect(() =>
      assertValidOperatingTerms({ ...VALID, defaultMaintenanceShare: VALID.defaultDailyTarget }),
    ).toThrow(refusal("validation.maintenanceShareTooHigh"));
  });

  it("accepts a share of exactly zero", () => {
    expect(() => assertValidOperatingTerms({ ...VALID, defaultMaintenanceShare: 0 })).not.toThrow();
  });
});

describe("a fixed parity", () => {
  const rate = (foreignCode: string, scaledRate: number) => ({
    ...VALID,
    currency: { code: "XTS", minorUnitExponent: 0 },
    fixedRate: { foreignCode, scaledRate, foreignMinorUnitExponent: 2 },
  });

  it("rejects a rate of zero or less", () => {
    expect(() => assertValidOperatingTerms(rate("EUR", 0))).toThrow(MISCONFIGURED);
    expect(() => assertValidOperatingTerms(rate("EUR", -1))).toThrow(MISCONFIGURED);
  });

  it("holds the rate as whole millionths: a float never enters", () => {
    expect(() => assertValidOperatingTerms(rate("EUR", 655.957))).toThrow(MISCONFIGURED);
    expect(() => assertValidOperatingTerms(rate("EUR", 655_957_000))).not.toThrow();
  });

  it("rejects a parity between a currency and itself", () => {
    expect(() => assertValidOperatingTerms(rate("XTS", 1_000_000))).toThrow(
      /two different currencies/i,
    );
  });

  it("is optional, because most currency pairs float", () => {
    const { fixedRate: _unused, ...withoutRate } = VALID;
    expect(() => assertValidOperatingTerms(withoutRate)).not.toThrow();
  });
});

describe("MONDAY_TO_FRIDAY", () => {
  it("is the five weekdays, in order", () => {
    expect(MONDAY_TO_FRIDAY).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("maintenanceShareBreaches", () => {
  it("keeps the share strictly below the day it is taken from", () => {
    expect(maintenanceShareBreaches({ dailyTarget: 6000, maintenanceShare: 5999 })).toEqual([]);
    expect(maintenanceShareBreaches({ dailyTarget: 6000, maintenanceShare: 6000 })).toEqual([
      expect.objectContaining({
        field: "maintenanceShare",
        messageKey: "validation.maintenanceShareTooHigh",
      }),
    ]);
  });
});

describe("operatingStructureBreaches", () => {
  const pegged = {
    timeZone: "Etc/GMT-1",
    currency: { code: "XAF", minorUnitExponent: 0 },
    fixedRate: { foreignCode: "EUR", foreignMinorUnitExponent: 2, scaledRate: 655_957_000 },
  };

  it("finds nothing wrong with terms a fleet runs on", () => {
    expect(operatingStructureBreaches(pegged)).toEqual([]);
    expect(operatingStructureBreaches({ ...pegged, fixedRate: null })).toEqual([]);
  });

  it("puts each refusal on the field a person typed it in", () => {
    const breaches = operatingStructureBreaches({
      timeZone: "Mars/Olympus",
      currency: { code: "xaf", minorUnitExponent: 5 },
      fixedRate: { foreignCode: "EURO", foreignMinorUnitExponent: -1, scaledRate: 0 },
    });
    expect(breaches.map((breach) => [breach.field, breach.messageKey])).toEqual([
      ["timeZone", "validation.timeZoneUnknown"],
      ["currencyCode", "validation.currencyCodeFormat"],
      ["minorUnitExponent", "validation.minorUnitExponent"],
      ["foreignCurrencyCode", "validation.currencyCodeFormat"],
      ["foreignMinorUnitExponent", "validation.minorUnitExponent"],
      ["pegRate", "validation.pegRatePositive"],
    ]);
  });

  it("refuses a peg from a currency to itself", () => {
    expect(
      operatingStructureBreaches({
        ...pegged,
        fixedRate: { ...pegged.fixedRate, foreignCode: "XAF" },
      }).map((breach) => breach.messageKey),
    ).toEqual(["validation.pegSameCurrency"]);
  });
});

describe("foreignCurrencyOf", () => {
  it("is the pegged currency, or none", () => {
    expect(foreignCurrencyOf(EXAMPLE_TERMS.pegged)).toEqual({ code: "EUR", minorUnitExponent: 2 });
    expect(foreignCurrencyOf(EXAMPLE_TERMS.osaka)).toBeNull();
  });
});
