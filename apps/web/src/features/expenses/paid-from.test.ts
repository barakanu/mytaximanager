import { describe, expect, it } from "vitest";
import { ExpenseCategory } from "@mtm/domain";
import {
  belowZero,
  chosenStandDown,
  paidFrom,
  paidFromFundByDefault,
  savedFollowUp,
} from "./paid-from";

const BALANCES = { cash: 20_000, maintenanceFund: 5_000 };
const XAF = { code: "XAF", minorUnitExponent: 0 };

describe("the account an expense is paid from", () => {
  it("follows the category until the manager picks one", () => {
    expect(paidFrom(ExpenseCategory.REPAIR, null)).toBe("MAINTENANCE_FUND");
    expect(paidFrom(ExpenseCategory.FUEL, null)).toBe("CASH");
    expect(paidFrom(ExpenseCategory.REPAIR, "CASH")).toBe("CASH");
    expect(paidFromFundByDefault(ExpenseCategory.PARTS)).toBe(true);
    expect(paidFromFundByDefault(ExpenseCategory.INSURANCE)).toBe(false);
  });
});

describe("a payment below zero", () => {
  it("is said when the amount is more than the account holds, and only then", () => {
    expect(belowZero("6000", "MAINTENANCE_FUND", BALANCES, XAF)).toEqual({
      account: "MAINTENANCE_FUND",
      balance: 5_000,
    });
    expect(belowZero("5000", "MAINTENANCE_FUND", BALANCES, XAF)).toBeNull();
    expect(belowZero("6000", "CASH", BALANCES, XAF)).toBeNull();
  });

  it("says nothing of an amount not yet typed, nor without balances", () => {
    expect(belowZero("", "CASH", BALANCES, XAF)).toBeNull();
    expect(belowZero("abc", "CASH", BALANCES, XAF)).toBeNull();
    expect(belowZero("99999", "CASH", null, XAF)).toBeNull();
  });
});

describe("what a saved expense leads to", () => {
  const motorcycle = { id: "m-1", number: 4 };

  it("offers the new paper of an insurance paid for a motorcycle", () => {
    expect(
      savedFollowUp({
        category: ExpenseCategory.INSURANCE,
        motorcycle,
        day: "2026-09-27",
        belowZero: null,
      }),
    ).toEqual({
      insurancePaper: { motorcycleId: "m-1", number: 4, issuedOn: "2026-09-27" },
      belowZero: null,
    });
  });

  it("repeats an account taken below zero, and is nothing otherwise", () => {
    const warning = { account: "CASH" as const, balance: 1_000 };
    expect(
      savedFollowUp({
        category: ExpenseCategory.FUEL,
        motorcycle,
        day: "2026-09-27",
        belowZero: warning,
      }),
    ).toEqual({ insurancePaper: null, belowZero: warning });
    expect(
      savedFollowUp({
        category: ExpenseCategory.INSURANCE,
        motorcycle: null,
        day: "2026-09-27",
        belowZero: null,
      }),
    ).toBeNull();
  });
});

describe("chosenStandDown", () => {
  const offered = [{ id: "running" }, { id: "ended" }];

  it("names the first offered until the manager picks", () => {
    expect(chosenStandDown(offered, null)).toBe("running");
  });

  it("keeps what the manager picked, none included", () => {
    expect(chosenStandDown(offered, "ended")).toBe("ended");
    expect(chosenStandDown(offered, "")).toBe("");
  });

  it("drops a pick no longer offered, and names nothing when nothing is", () => {
    expect(chosenStandDown(offered, "another motorcycle's")).toBe("running");
    expect(chosenStandDown([], "running")).toBe("");
  });
});
