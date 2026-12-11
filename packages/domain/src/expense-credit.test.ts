import { describe, expect, it } from "vitest";
import { ExpenseCategory } from "./enums";
import { creditWordingBreaches, expenseCreditBreaches } from "./expense-credit";

describe("expenseCreditBreaches", () => {
  const paid = {
    onCredit: false,
    category: ExpenseCategory.FUEL,
    supplier: null,
  };

  it("accepts a cost paid today, even with no supplier", () => {
    expect(expenseCreditBreaches(paid)).toEqual([]);
  });

  it("accepts a repair on credit that names the garage", () => {
    expect(
      expenseCreditBreaches({
        onCredit: true,
        category: ExpenseCategory.REPAIR,
        supplier: "Garage",
      }),
    ).toEqual([]);
  });

  it("refuses a cost on credit with no supplier", () => {
    expect(
      expenseCreditBreaches({
        onCredit: true,
        category: ExpenseCategory.PARTS,
        supplier: "  ",
      }),
    ).toEqual([
      expect.objectContaining({ field: "supplier", messageKey: "expense.onCreditNeedsSupplier" }),
    ]);
  });

  it("refuses a motorcycle purchase on credit", () => {
    expect(
      expenseCreditBreaches({
        onCredit: true,
        category: ExpenseCategory.ACQUISITION,
        supplier: "Dealer",
      }),
    ).toEqual([
      expect.objectContaining({ field: "category", messageKey: "expense.acquisitionOnCredit" }),
    ]);
  });
});

describe("creditWordingBreaches", () => {
  it("leaves the wording of a paid cost free", () => {
    expect(creditWordingBreaches({ onCredit: false, supplier: null }, "Pump")).toEqual([]);
    expect(creditWordingBreaches({ onCredit: false, supplier: "Pump" }, null)).toEqual([]);
  });

  it("accepts the supplier a cost on credit already names", () => {
    expect(creditWordingBreaches({ onCredit: true, supplier: "Garage" }, "Garage")).toEqual([]);
  });

  it("refuses another supplier, or none, on a cost on credit", () => {
    for (const supplier of ["Another garage", null]) {
      expect(creditWordingBreaches({ onCredit: true, supplier: "Garage" }, supplier)).toEqual([
        expect.objectContaining({
          field: "supplier",
          messageKey: "expense.onCreditKeepsSupplier",
        }),
      ]);
    }
  });
});
