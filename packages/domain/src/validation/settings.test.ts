import { describe, expect, it } from "vitest";
import { fieldMessageKeys } from "./primitives";
import {
  alertWindowsSchema,
  languageAndMailSchema,
  operatingDefaultsSchema,
  operatingStructureSchema,
  periodClosingInputSchema,
  reminderTimesSchema,
  reportThresholdsSchema,
  revertChangeInputSchema,
} from "./settings";
import { MUTATION } from "../test/ids";

describe("operatingDefaultsSchema", () => {
  it("refuses a maintenance share that is not strictly below the target, on its field", () => {
    const parsed = operatingDefaultsSchema.safeParse({
      defaultDailyTarget: 6000,
      defaultMaintenanceShare: 6000,
      reason: "trying to raise share",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      defaultMaintenanceShare: "validation.maintenanceShareTooHigh",
    });
  });
});

describe("revertChangeInputSchema", () => {
  it("requires the audit event and a reason", () => {
    expect(
      revertChangeInputSchema.safeParse({ auditEventId: MUTATION, reason: "undo" }).success,
    ).toBe(true);
    expect(
      revertChangeInputSchema.safeParse({ auditEventId: MUTATION, reason: "  " }).success,
    ).toBe(false);
  });
});

describe("periodClosingInputSchema", () => {
  it("closes nothing until the box saying it is final is ticked", () => {
    for (const acknowledged of [false, undefined, "on"]) {
      const parsed = periodClosingInputSchema.safeParse({ through: "2026-08-31", acknowledged });
      expect(parsed.success).toBe(false);
      expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
        acknowledged: "common.requiredField",
      });
    }
    expect(
      periodClosingInputSchema.safeParse({ through: "2026-08-31", acknowledged: true }).success,
    ).toBe(true);
  });
});

describe("operatingStructureSchema", () => {
  const typed = {
    timeZone: "Etc/GMT-1",
    currencyCode: "xaf",
    minorUnitExponent: 0,
    pegged: true,
    foreignCurrencyCode: "eur",
    foreignMinorUnitExponent: 2,
    pegRate: "655,957",
    reason: "the terms as agreed",
  };

  it("reads a peg typed with its decimals into whole millionths", () => {
    const parsed = operatingStructureSchema.parse(typed);
    expect(parsed).toEqual({
      timeZone: "Etc/GMT-1",
      currency: { code: "XAF", minorUnitExponent: 0 },
      fixedRate: { foreignCode: "EUR", foreignMinorUnitExponent: 2, scaledRate: 655_957_000 },
      reason: "the terms as agreed",
    });
  });

  it("leaves the peg out when the fleet is pegged to nothing", () => {
    const parsed = operatingStructureSchema.parse({ ...typed, pegged: false, pegRate: "" });
    expect(parsed.fixedRate).toBeNull();
  });

  it("puts an unknown zone and an unreadable rate on their fields", () => {
    const parsed = operatingStructureSchema.safeParse({
      ...typed,
      timeZone: "Mars/Olympus",
      pegRate: "a lot",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      timeZone: "validation.timeZoneUnknown",
      pegRate: "validation.pegRatePositive",
    });
  });
});

describe("the reminders, windows and thresholds", () => {
  it("reads the hours a time field sends as minutes after midnight", () => {
    expect(
      reminderTimesSchema.parse({
        missingRevenueRemindAt: "19:30",
        overdueDebtsRemindAt: "19:45",
        fleetAttentionRemindAt: "06:00",
        reason: "later evenings",
      }),
    ).toMatchObject({ missingRevenueRemindAt: 1170, fleetAttentionRemindAt: 360 });
  });

  it("keeps each expected paper once, in the screens' order", () => {
    const parsed = alertWindowsSchema.parse({
      paperWarningDays: 45,
      expectedPaperKinds: ["ROAD_TAX", "INSURANCE", "ROAD_TAX"],
      expectedDriverPaperKinds: ["MEDICAL", "LICENCE", "LICENCE"],
      taskSoonDays: 3,
      debtSoonDays: 10,
      catchUpDays: 30,
      repairBillDays: 60,
      reason: "a longer look ahead",
    });
    expect(parsed.expectedPaperKinds).toEqual(["INSURANCE", "ROAD_TAX"]);
    expect(parsed.expectedDriverPaperKinds).toEqual(["LICENCE", "MEDICAL"]);
    expect(parsed.repairBillDays).toBe(60);
  });

  it("takes no day at all after an immobilisation ends, and refuses a negative or a year and a day", () => {
    const windows = {
      paperWarningDays: 30,
      expectedPaperKinds: ["INSURANCE"],
      expectedDriverPaperKinds: ["LICENCE"],
      taskSoonDays: 7,
      debtSoonDays: 7,
      catchUpDays: 21,
      reason: "only what is still at the garage",
    };
    expect(alertWindowsSchema.parse({ ...windows, repairBillDays: 0 }).repairBillDays).toBe(0);
    for (const repairBillDays of [-1, 366, 1.5]) {
      const parsed = alertWindowsSchema.safeParse({ ...windows, repairBillDays });
      expect(parsed.error && Object.keys(fieldMessageKeys(parsed.error))).toEqual([
        "repairBillDays",
      ]);
    }
  });

  it("refuses a window the database would refuse, on its field", () => {
    const parsed = alertWindowsSchema.safeParse({
      paperWarningDays: 366,
      expectedPaperKinds: [],
      expectedDriverPaperKinds: [],
      taskSoonDays: 7,
      debtSoonDays: 7,
      catchUpDays: 21,
      repairBillDays: 30,
      reason: "too far",
    });
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      paperWarningDays: "validation.settingOutOfRange",
    });
  });

  it("refuses completeness bands that do not rise towards complete", () => {
    const parsed = reportThresholdsSchema.safeParse({
      targetMetRate: 85,
      completenessGoodFrom: 100,
      completenessFairFrom: 95,
      completenessPoorFrom: 97,
      paybackHorizonWeeks: 156,
      confirmTakingsFromRate: 200,
      reason: "bands",
    });
    expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
      completenessPoorFrom: "validation.completenessBandsOrder",
    });
  });

  it("refuses a sender name that could break the mail's header", () => {
    const schema = languageAndMailSchema(["fr", "en"]);
    for (const mailSenderName of ['Fleet "Ops"', "Fleet <ops>", "Fleet\nBcc: x"]) {
      const parsed = schema.safeParse({ defaultLocale: "fr", mailSenderName, reason: "name" });
      expect(parsed.error && fieldMessageKeys(parsed.error)).toEqual({
        mailSenderName: "validation.senderNameCharacters",
      });
    }
    expect(
      schema.parse({ defaultLocale: "en", mailSenderName: "Demo Fleet", reason: "name" }),
    ).toMatchObject({ defaultLocale: "en", mailSenderName: "Demo Fleet" });
  });
});
