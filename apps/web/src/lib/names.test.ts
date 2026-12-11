import { describe, expect, it } from "vitest";
import { accountName, debtPartyLabel, driverName } from "./names";

/** Answers with the key, which is all these need to tell the two fallbacks apart. */
const t = (key: string) => key;

describe("accountName", () => {
  it("is the account's own name while it has one", () => {
    expect(accountName("Ada Lovelace", t)).toBe("Ada Lovelace");
  });

  it("falls back for an erased account, whose row stays with an empty name", () => {
    // What `createdBy?.name` reads on a record whose author has been erased:
    // the row is there, so `??` and a test on the object both let "" through.
    const createdBy: { name: string } | null = { name: "" };
    expect(accountName(createdBy?.name, t)).toBe("settings.erasedAccount");
    expect(accountName("   ", t)).toBe("settings.erasedAccount");
  });

  it("falls back when there is no name at all", () => {
    expect(accountName(null, t)).toBe("settings.erasedAccount");
    expect(accountName(undefined, t)).toBe("settings.erasedAccount");
  });
});

describe("driverName", () => {
  it("is the driver's own name while they have one", () => {
    expect(driverName("Chien-Shiung Wu", t)).toBe("Chien-Shiung Wu");
  });

  it("falls back for an anonymised driver, with the driver's wording", () => {
    expect(driverName("", t)).toBe("driver.anonymized");
    expect(driverName(null, t)).toBe("driver.anonymized");
  });
});

describe("debtPartyLabel", () => {
  it("names the supplier a debt was contracted with", () => {
    expect(debtPartyLabel({ counterparty: "Atelier Curie", driver: null }, t)).toBe(
      "Atelier Curie",
    );
  });

  it("names the driver an advance was made to", () => {
    expect(debtPartyLabel({ counterparty: null, driver: { name: "Rosalind Franklin" } }, t)).toBe(
      "Rosalind Franklin",
    );
  });

  it("falls back for an advance whose driver has been anonymised", () => {
    expect(debtPartyLabel({ counterparty: null, driver: { name: "" } }, t)).toBe(
      "driver.anonymized",
    );
  });

  it("falls back when the debt names nobody at all", () => {
    expect(debtPartyLabel({ counterparty: null, driver: null }, t)).toBe("driver.anonymized");
  });

  it("says a driver has left, whose advance is still owed", () => {
    const named = (key: string, values?: { name: string }) =>
      values ? `${key}(${values.name})` : key;
    expect(
      debtPartyLabel(
        { counterparty: null, driver: { name: "Lise Meitner", status: "LEFT" } },
        named,
      ),
    ).toBe("driver.gone(Lise Meitner)");
    expect(
      debtPartyLabel(
        { counterparty: null, driver: { name: "Lise Meitner", status: "ACTIVE" } },
        named,
      ),
    ).toBe("Lise Meitner");
  });
});
