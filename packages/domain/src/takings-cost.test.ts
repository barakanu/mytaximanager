import { describe, expect, it } from "vitest";
import { ExpenseCategory } from "./enums";
import { takingsCostAccount, takingsCostBreaches } from "./takings-cost";

const fuel = {
  category: ExpenseCategory.FUEL,
  amount: 2_000,
  description: "Full tank",
};

describe("takingsCostBreaches", () => {
  it("accepts a running cost that is part of what the day earned", () => {
    expect(takingsCostBreaches({ ...fuel, takings: 6_000 })).toEqual([]);
    expect(takingsCostBreaches({ ...fuel, amount: 6_000, takings: 6_000 })).toEqual([]);
  });

  it("refuses nothing, capital, an advance, a blank, and a cost larger than the day", () => {
    expect(takingsCostBreaches({ ...fuel, amount: 0 }).map((breach) => breach.messageKey)).toEqual([
      "validation.amountPositive",
    ]);
    expect(
      takingsCostBreaches({ ...fuel, category: ExpenseCategory.ACQUISITION }).map(
        (breach) => breach.messageKey,
      ),
    ).toEqual(["takingsCost.notAnOperatingCost"]);
    expect(
      takingsCostBreaches({ ...fuel, category: ExpenseCategory.DRIVER_ADVANCE }).map(
        (breach) => breach.messageKey,
      ),
    ).toEqual(["takingsCost.notAnOperatingCost"]);
    expect(takingsCostBreaches({ ...fuel, description: "  " }).map((b) => b.messageKey)).toEqual([
      "common.requiredField",
    ]);
    expect(takingsCostBreaches({ ...fuel, takings: 1_000 })[0]).toMatchObject({
      messageKey: "takingsCost.exceedsTakings",
      params: { takings: 1_000 },
    });
  });
});

describe("takingsCostAccount", () => {
  it("follows the category: fuel from the cash box, a repair from the fund", () => {
    expect(takingsCostAccount(ExpenseCategory.FUEL)).toBe("CASH");
    expect(takingsCostAccount(ExpenseCategory.REPAIR)).toBe("MAINTENANCE_FUND");
  });
});
