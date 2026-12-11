import { describe, expect, it } from "vitest";
import { toBusinessDay } from "./calendar/business-day";
import {
  DEFAULT_FLEET_SETTINGS,
  type FleetSettings,
  completenessBandBreaches,
  expectedPaperKindsOf,
  fleetSettingsBreaches,
  readTimeOfDay,
  reminderTimesOn,
  rescheduleReminders,
  timeOfDayText,
} from "./fleet-settings";

const TODAY = toBusinessDay("2026-09-27");
const TOMORROW = toBusinessDay("2026-09-28");
const YESTERDAY = toBusinessDay("2026-09-26");

const EVENING = {
  missingRevenue: 19 * 60,
  overdueDebts: 19 * 60 + 15,
  fleetAttention: 7 * 60 + 30,
};
const LATER = { missingRevenue: 20 * 60, overdueDebts: 20 * 60 + 30, fleetAttention: 8 * 60 };

function after(settings: FleetSettings, wanted: typeof EVENING, today = TODAY): FleetSettings {
  return { ...settings, ...rescheduleReminders(settings, wanted, today) };
}

describe("the settings a new database starts from", () => {
  it("are the figures the code held as literals", () => {
    expect(reminderTimesOn(DEFAULT_FLEET_SETTINGS, TODAY)).toEqual(EVENING);
    expect(DEFAULT_FLEET_SETTINGS).toMatchObject({
      paperWarningDays: 30,
      expectedPaperKinds: ["INSURANCE"],
      expectedDriverPaperKinds: ["LICENCE"],
      taskSoonDays: 7,
      debtSoonDays: 7,
      catchUpDays: 21,
      repairBillDays: 30,
      targetMetRate: 85,
      completenessGoodFrom: 100,
      completenessFairFrom: 95,
      completenessPoorFrom: 80,
      paybackHorizonWeeks: 156,
      confirmTakingsFromRate: 200,
      defaultLocale: "fr",
    });
  });
});

describe("a reminder hour changed during the day", () => {
  it("keeps today's times and applies the new ones from tomorrow", () => {
    const changed = after(DEFAULT_FLEET_SETTINGS, LATER);
    expect(changed.remindersFrom).toBe(TOMORROW);
    expect(reminderTimesOn(changed, TODAY)).toEqual(EVENING);
    expect(reminderTimesOn(changed, YESTERDAY)).toEqual(EVENING);
    expect(reminderTimesOn(changed, TOMORROW)).toEqual(LATER);
  });

  it("changed twice the same day, still leaves today alone", () => {
    const again = after(after(DEFAULT_FLEET_SETTINGS, LATER), {
      ...LATER,
      missingRevenue: 21 * 60,
    });
    expect(reminderTimesOn(again, TODAY)).toEqual(EVENING);
    expect(reminderTimesOn(again, TOMORROW).missingRevenue).toBe(21 * 60);
  });

  it("changed back to today's times, withdraws the change not yet in force", () => {
    const withdrawn = after(after(DEFAULT_FLEET_SETTINGS, LATER), EVENING);
    expect(withdrawn.remindersFrom).toBeNull();
    expect(withdrawn.earlierMissingRevenueRemindAt).toBeNull();
    expect(reminderTimesOn(withdrawn, TOMORROW)).toEqual(EVENING);
  });

  it("changed to the times already chosen, changes nothing", () => {
    const changed = after(DEFAULT_FLEET_SETTINGS, LATER);
    expect(after(changed, LATER)).toEqual(changed);
    expect(after(DEFAULT_FLEET_SETTINGS, EVENING)).toEqual(DEFAULT_FLEET_SETTINGS);
  });

  it("changed again once the first change is in force, keeps that day's times", () => {
    const first = after(DEFAULT_FLEET_SETTINGS, LATER, YESTERDAY);
    expect(reminderTimesOn(first, TODAY)).toEqual(LATER);
    const second = after(first, EVENING);
    expect(second.remindersFrom).toBe(TOMORROW);
    expect(reminderTimesOn(second, TODAY)).toEqual(LATER);
    expect(reminderTimesOn(second, TOMORROW)).toEqual(EVENING);
  });
});

describe("a time of day", () => {
  it("is written and read as a time field holds it", () => {
    expect(timeOfDayText(19 * 60 + 5)).toBe("19:05");
    expect(timeOfDayText(0)).toBe("00:00");
    expect(readTimeOfDay("07:30")).toBe(450);
    expect(readTimeOfDay(" 23:59 ")).toBe(1439);
  });

  it("refuses what is not one", () => {
    expect(readTimeOfDay("24:00")).toBeNull();
    expect(readTimeOfDay("7:30")).toBeNull();
    expect(readTimeOfDay("19h00")).toBeNull();
  });
});

describe("the completeness bands", () => {
  it("rise towards complete", () => {
    expect(
      completenessBandBreaches({
        completenessGoodFrom: 100,
        completenessFairFrom: 95,
        completenessPoorFrom: 80,
      }),
    ).toEqual([]);
    expect(
      completenessBandBreaches({
        completenessGoodFrom: 90,
        completenessFairFrom: 95,
        completenessPoorFrom: 96,
      }).map((breach) => breach.field),
    ).toEqual(["completenessFairFrom", "completenessPoorFrom"]);
  });
});

describe("a whole settings row", () => {
  it("breaks nothing as a new database starts it", () => {
    expect(fleetSettingsBreaches(DEFAULT_FLEET_SETTINGS)).toEqual([]);
  });

  it("is refused on each field the database's CHECKs would refuse", () => {
    const breaches = fleetSettingsBreaches({
      ...DEFAULT_FLEET_SETTINGS,
      missingRevenueRemindAt: 1440,
      paperWarningDays: 366,
      catchUpDays: 0,
      repairBillDays: 366,
      confirmTakingsFromRate: 100,
      completenessPoorFrom: 99,
      mailSenderName: "Fleet\r\nBcc: someone",
    });
    expect(breaches.map((breach) => breach.field)).toEqual([
      "missingRevenueRemindAt",
      "paperWarningDays",
      "catchUpDays",
      "repairBillDays",
      "confirmTakingsFromRate",
      "completenessPoorFrom",
      "mailSenderName",
    ]);
  });
});

describe("the papers every motorcycle must carry", () => {
  it("are known kinds, each once, in the screens' order", () => {
    expect(expectedPaperKindsOf(["ROAD_TAX", "INSURANCE", "INSURANCE", "PASSPORT"])).toEqual([
      "INSURANCE",
      "ROAD_TAX",
    ]);
  });
});
