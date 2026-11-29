import { describe, expect, it } from "vitest";
import {
  FLEET_REFERENCE_PATTERN,
  FleetStatus,
  PLANS,
  SubscriptionPlan,
  coverageFor,
  planFor,
  priceCurrencyFor,
  priceFor,
} from "./index";
import {
  creditNoteNumber,
  creditNoteNumberPrefix,
  invoiceNumber,
  invoiceNumberPrefix,
  invoiceTotals,
} from "./pricing";

describe("planFor", () => {
  it("picks the smallest plan that holds the fleet", () => {
    expect(planFor(0).plan).toBe(SubscriptionPlan.ESSENTIAL);
    expect(planFor(3).plan).toBe(SubscriptionPlan.ESSENTIAL);
    expect(planFor(4).plan).toBe(SubscriptionPlan.PRO);
    expect(planFor(10).plan).toBe(SubscriptionPlan.PRO);
    expect(planFor(11).plan).toBe(SubscriptionPlan.FLEET);
    expect(planFor(400).plan).toBe(SubscriptionPlan.FLEET);
  });

  it("lists plans smallest first, the last without a ceiling", () => {
    const ceilings = PLANS.map((terms) => terms.upToMotorcycles);
    expect(ceilings.at(-1)).toBeNull();
    const bounded = ceilings.slice(0, -1) as number[];
    expect([...bounded].sort((a, b) => a - b)).toEqual(bounded);
    const prices = PLANS.map((terms) => terms.monthly);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });
});

describe("priceFor", () => {
  it("charges the month, and a year at ten months", () => {
    expect(priceFor(SubscriptionPlan.ESSENTIAL, 1)).toBe(5_000);
    expect(priceFor(SubscriptionPlan.ESSENTIAL, 3)).toBe(15_000);
    expect(priceFor(SubscriptionPlan.PRO, 12)).toBe(125_000);
    expect(priceFor(SubscriptionPlan.FLEET, 14)).toBe(12 * 25_000);
  });
});

describe("priceCurrencyFor", () => {
  it("writes prices in the fleet's own franc, West African otherwise", () => {
    expect(priceCurrencyFor("XAF").code).toBe("XAF");
    expect(priceCurrencyFor("XOF").code).toBe("XOF");
    expect(priceCurrencyFor("GHS").code).toBe("XOF");
  });
});

describe("coverageFor", () => {
  const today = "2026-10-16";

  it("starts a fleet on trial on the day its trial ends", () => {
    const fleet = {
      status: FleetStatus.TRIAL,
      trialEndsAt: new Date("2026-11-15T17:00:00.000Z"),
      paidThroughOn: null,
    };
    expect(coverageFor(fleet, 1, today)).toEqual({ from: "2026-11-15", through: "2026-12-14" });
  });

  it("starts a fleet whose trial has run out today", () => {
    const fleet = {
      status: FleetStatus.TRIAL,
      trialEndsAt: new Date("2026-10-01T00:00:00.000Z"),
      paidThroughOn: null,
    };
    expect(coverageFor(fleet, 3, today)).toEqual({ from: "2026-10-16", through: "2027-01-15" });
  });

  it("continues a paid period the day after it ends", () => {
    const fleet = {
      status: FleetStatus.ACTIVE,
      trialEndsAt: null,
      paidThroughOn: new Date("2026-10-31T00:00:00.000Z"),
    };
    expect(coverageFor(fleet, 12, today)).toEqual({ from: "2026-11-01", through: "2027-10-31" });
  });

  it("continues from today when the paid period ends today, without losing it", () => {
    const fleet = {
      status: FleetStatus.ACTIVE,
      trialEndsAt: null,
      paidThroughOn: new Date("2026-10-16T00:00:00.000Z"),
    };
    expect(coverageFor(fleet, 1, today).from).toBe("2026-10-17");
  });

  it("starts a lapsed, suspended or open-ended fleet today", () => {
    const lapsed = {
      status: FleetStatus.ACTIVE,
      trialEndsAt: null,
      paidThroughOn: new Date("2026-09-30T00:00:00.000Z"),
    };
    const suspended = { status: FleetStatus.SUSPENDED, trialEndsAt: null, paidThroughOn: null };
    const open = { status: FleetStatus.ACTIVE, trialEndsAt: null, paidThroughOn: null };
    for (const fleet of [lapsed, suspended, open]) {
      expect(coverageFor(fleet, 1, today).from).toBe(today);
    }
  });

  it("holds the end of a short month", () => {
    const fleet = { status: FleetStatus.SUSPENDED, trialEndsAt: null, paidThroughOn: null };
    expect(coverageFor(fleet, 1, "2027-01-31")).toEqual({
      from: "2027-01-31",
      through: "2027-02-27",
    });
    expect(coverageFor(fleet, 1, "2028-01-31").through).toBe("2028-02-28");
  });
});

describe("references and invoices", () => {
  it("numbers an invoice in one platform series per year", () => {
    expect(invoiceNumber(2026, 1)).toBe("FAC-2026-0001");
    expect(invoiceNumber(2026, 42)).toBe("FAC-2026-0042");
    expect(invoiceNumberPrefix(2026)).toBe("FAC-2026-");
  });

  it("numbers a credit note in its own platform series per year", () => {
    expect(creditNoteNumber(2026, 1)).toBe("AVO-2026-0001");
    expect(creditNoteNumberPrefix(2026)).toBe("AVO-2026-");
  });

  it("knows a reference that cannot be misread", () => {
    expect(FLEET_REFERENCE_PATTERN.test("MT-4K7Q2F")).toBe(true);
    expect(FLEET_REFERENCE_PATTERN.test("MT-4K7O2F")).toBe(false);
    expect(FLEET_REFERENCE_PATTERN.test("MT-4K7Q2")).toBe(false);
  });

  it("splits a TTC amount only under the standard VAT regime", () => {
    expect(invoiceTotals(12_000, "export", 20)).toEqual({
      net: 12_000,
      tax: 0,
      gross: 12_000,
      ratePercent: 0,
    });
    expect(invoiceTotals(12_000, "franchise", 20)).toEqual({
      net: 12_000,
      tax: 0,
      gross: 12_000,
      ratePercent: 0,
    });
    expect(invoiceTotals(12_000, "standard", 20)).toEqual({
      net: 10_000,
      tax: 2_000,
      gross: 12_000,
      ratePercent: 20,
    });
  });
});
