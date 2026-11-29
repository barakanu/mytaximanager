import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { creditDebtMutationId, expenseSettlementFacts } from "./expense-credit";

describe("expenseSettlementFacts", () => {
  const paid = {
    clientMutationId: "00000000-0000-7000-8000-000000000001",
    date: toBusinessDay("2026-09-07"),
    category: "FUEL" as const,
    amount: 4_000,
    description: "Fuel",
  };

  it("defaults a paid cost to cash", () => {
    expect(expenseSettlementFacts(paid)).toEqual({ onCredit: false, account: "CASH" });
    expect(expenseSettlementFacts({ ...paid, account: "MAINTENANCE_FUND" })).toEqual({
      onCredit: false,
      account: "MAINTENANCE_FUND",
    });
  });

  it("drops the account when the cost is owed", () => {
    expect(expenseSettlementFacts({ ...paid, onCredit: true, account: "CASH" })).toEqual({
      onCredit: true,
      account: null,
    });
  });
});

describe("creditDebtMutationId", () => {
  it("is the same every time it is asked for the same expense mutation id", () => {
    const id = "00000000-0000-7000-8000-000000000001";
    expect(creditDebtMutationId(id)).toBe(creditDebtMutationId(id));
    expect(creditDebtMutationId(id)).not.toBe(id);
  });
});
