import { describe, expect, it } from "vitest";
import {
  Account,
  CAPITAL_EXPENSE_CATEGORIES,
  CAPITAL_PARTNER_ROLES,
  DebtType,
  ExpenseCategory,
  FLEET_MANAGER_ROLES,
  Role,
  defaultExpenseAccount,
  isCapitalPartner,
  isDriverAdvance,
  isDriverReceivable,
  isFleetLiability,
  isFleetManager,
  isMemberOf,
  isOperatingCategory,
  loanCashFlow,
  membersOf,
  repaymentCashFlow,
} from "./enums";

describe("isFleetManager", () => {
  it("is true for managers and managing partners", () => {
    expect(isFleetManager(Role.MANAGER)).toBe(true);
    expect(isFleetManager(Role.MANAGER_PARTNER)).toBe(true);
    expect(isFleetManager(Role.PARTNER)).toBe(false);
  });
});

describe("isCapitalPartner", () => {
  it("is true for partners and managing partners", () => {
    expect(isCapitalPartner(Role.PARTNER)).toBe(true);
    expect(isCapitalPartner(Role.MANAGER_PARTNER)).toBe(true);
    expect(isCapitalPartner(Role.MANAGER)).toBe(false);
  });
});

describe("the role lists the queries read", () => {
  it("name exactly the roles each predicate accepts", () => {
    for (const role of membersOf(Role)) {
      expect(FLEET_MANAGER_ROLES.includes(role)).toBe(isFleetManager(role));
      expect(CAPITAL_PARTNER_ROLES.includes(role)).toBe(isCapitalPartner(role));
    }
  });
});

describe("isOperatingCategory", () => {
  it("leaves out a motorcycle bought, and only that", () => {
    expect(isOperatingCategory(ExpenseCategory.ACQUISITION)).toBe(false);
    expect(CAPITAL_EXPENSE_CATEGORIES).toEqual([ExpenseCategory.ACQUISITION]);
    for (const category of membersOf(ExpenseCategory)) {
      if (category !== ExpenseCategory.ACQUISITION)
        expect(isOperatingCategory(category)).toBe(true);
    }
  });
});

describe("defaultExpenseAccount", () => {
  it("pays a repair, its parts and a service from the fund, everything else from the cash box", () => {
    const fromFund = membersOf(ExpenseCategory).filter(
      (category) => defaultExpenseAccount(category) === Account.MAINTENANCE_FUND,
    );
    expect(fromFund).toEqual([
      ExpenseCategory.REPAIR,
      ExpenseCategory.PARTS,
      ExpenseCategory.MAINTENANCE,
    ]);
    expect(defaultExpenseAccount(ExpenseCategory.FUEL)).toBe(Account.CASH);
  });
});

describe("isMemberOf", () => {
  it("accepts every member of an enum and nothing else", () => {
    for (const account of membersOf(Account)) expect(isMemberOf(Account, account)).toBe(true);
    expect(isMemberOf(Account, "")).toBe(false);
    expect(isMemberOf(Account, "cash")).toBe(false);
    expect(isMemberOf(Account, "CASH ")).toBe(false);
  });
});

describe("a debt's type", () => {
  it("names an advance the other way from a liability, and says how opening moves cash", () => {
    expect(isDriverAdvance(DebtType.DRIVER_LOAN)).toBe(true);
    expect(isDriverAdvance(DebtType.SUPPLIER)).toBe(false);
    expect(isDriverAdvance(DebtType.CASH_LOAN)).toBe(false);
    expect(isDriverAdvance(DebtType.DRIVER_ARREARS)).toBe(false);
    expect(isDriverReceivable(DebtType.DRIVER_LOAN)).toBe(true);
    expect(isDriverReceivable(DebtType.DRIVER_ARREARS)).toBe(true);
    expect(isDriverReceivable(DebtType.SUPPLIER)).toBe(false);
    expect(isFleetLiability(DebtType.SUPPLIER)).toBe(true);
    expect(isFleetLiability(DebtType.CASH_LOAN)).toBe(true);
    expect(isFleetLiability(DebtType.DRIVER_LOAN)).toBe(false);
    expect(isFleetLiability(DebtType.DRIVER_ARREARS)).toBe(false);
    expect(loanCashFlow(DebtType.DRIVER_LOAN)).toBe("out");
    expect(loanCashFlow(DebtType.CASH_LOAN)).toBe("in");
    expect(loanCashFlow(DebtType.SUPPLIER)).toBeNull();
    expect(loanCashFlow(DebtType.DRIVER_ARREARS)).toBeNull();
    expect(repaymentCashFlow(DebtType.DRIVER_LOAN)).toBe("in");
    expect(repaymentCashFlow(DebtType.DRIVER_ARREARS)).toBe("in");
    expect(repaymentCashFlow(DebtType.SUPPLIER)).toBe("out");
    expect(repaymentCashFlow(DebtType.CASH_LOAN)).toBe("out");
  });
});
