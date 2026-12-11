import { describe, expect, it } from "vitest";
import {
  asSnapshot,
  auditFieldKind,
  changedFields,
  enumFieldOf,
  snapshotDay,
} from "./history-rules";

describe("changedFields", () => {
  it("lists what changed, in order, and hides identifiers and secrets", () => {
    expect(
      changedFields(
        { id: "a", amount: 6000, date: "2026-09-01", passwordHash: "old", note: null },
        { id: "b", amount: 60000, date: "2026-09-02", passwordHash: "new", note: null },
      ),
    ).toEqual(["amount", "date"]);
  });

  it("treats a field gone missing and a null as the same nothing", () => {
    expect(changedFields({ supplier: null }, {})).toEqual([]);
  });

  it("compares nested values by content", () => {
    expect(changedFields({ terms: { days: [1, 2] } }, { terms: { days: [1, 2] } })).toEqual([]);
    expect(changedFields({ terms: { days: [1, 2] } }, { terms: { days: [1, 3] } })).toEqual([
      "terms",
    ]);
  });

  it("hides every identifier, foreign keys included: a uuid says nothing to a reader", () => {
    expect(
      changedFields(
        { motorcycleId: "a", debtId: "b", voidedById: null, groupId: "g", amount: 1 },
        { motorcycleId: "c", debtId: "d", voidedById: "e", groupId: "h", amount: 2 },
      ),
    ).toEqual(["amount"]);
  });

  it("reads a creation or a deletion against nothing", () => {
    expect(changedFields(null, { amount: 1, id: "x" })).toEqual(["amount"]);
    expect(changedFields({ amount: 1 }, null)).toEqual(["amount"]);
  });
});

describe("auditFieldKind", () => {
  it("names money fields, hidden fields and the rest", () => {
    expect(auditFieldKind("amount")).toBe("money");
    expect(auditFieldKind("dailyTarget")).toBe("money");
    expect(auditFieldKind("clientMutationId")).toBe("hidden");
    expect(auditFieldKind("description")).toBe("plain");
  });

  it("reads a reminder's hour as a time of day, and a peg as a rate", () => {
    expect(auditFieldKind("missingRevenueRemindAt")).toBe("time");
    expect(auditFieldKind("earlierFleetAttentionRemindAt")).toBe("time");
    expect(auditFieldKind("pegScaled")).toBe("rate");
    expect(auditFieldKind("paperWarningDays")).toBe("plain");
  });
});

describe("enumFieldOf", () => {
  it("reads a status by the record it belongs to", () => {
    expect(enumFieldOf("Motorcycle", "status")).toBe("motorcycleStatus");
    expect(enumFieldOf("Driver", "status")).toBe("driverStatus");
    expect(enumFieldOf("Task", "status")).toBe("taskStatus");
  });

  it("reads a kind and a type the same way", () => {
    expect(enumFieldOf("MotorcyclePaper", "kind")).toBe("paperKind");
    expect(enumFieldOf("DriverPaper", "kind")).toBe("driverPaperKind");
    expect(enumFieldOf("LedgerGroup", "kind")).toBe("ledgerKind");
    expect(enumFieldOf("LogEntry", "kind")).toBe("logEntryKind");
    expect(enumFieldOf("Debt", "type")).toBe("debtType");
    expect(enumFieldOf("Revenue", "type")).toBe("revenueType");
  });

  it("reads the settings' language and papers in their own words", () => {
    expect(enumFieldOf("FleetSettings", "defaultLocale")).toBe("locale");
    expect(enumFieldOf("FleetSettings", "expectedPaperKinds")).toBe("paperKind");
    expect(enumFieldOf("FleetSettings", "expectedDriverPaperKinds")).toBe("driverPaperKind");
  });

  it("names an account on every record that holds one", () => {
    for (const entity of [
      "Expense",
      "Repayment",
      "Sale",
      "Payout",
      "CashCount",
      "LedgerGroup",
    ] as const) {
      expect(enumFieldOf(entity, "account")).toBe("account");
    }
  });

  it("leaves free text and figures alone", () => {
    expect(enumFieldOf("Expense", "description")).toBeNull();
    expect(enumFieldOf("Revenue", "amount")).toBeNull();
    expect(enumFieldOf("Attachment", "kind")).toBeNull();
  });
});

describe("snapshotDay", () => {
  it("reads a stored date, bare or as its midnight instant", () => {
    expect(snapshotDay("2026-09-01")).toBe("2026-09-01");
    expect(snapshotDay("2026-09-01T00:00:00.000Z")).toBe("2026-09-01");
  });

  it("leaves anything else alone", () => {
    expect(snapshotDay("Moto 3")).toBeNull();
    expect(snapshotDay(20260901)).toBeNull();
    expect(snapshotDay("2026-13-45")).toBeNull();
  });
});

describe("asSnapshot", () => {
  it("keeps a field map and refuses anything else", () => {
    expect(asSnapshot({ a: 1 })).toEqual({ a: 1 });
    expect(asSnapshot(null)).toBeNull();
    expect(asSnapshot([1])).toBeNull();
    expect(asSnapshot("x")).toBeNull();
  });
});
