import { describe, expect, it } from "vitest";
import { toBusinessDay } from "./calendar/business-day";
import { DEFAULT_FLEET_SETTINGS, type FleetSettings } from "./fleet-settings";
import { lastOwedDay } from "./owed-days";

const UTC_PLUS_ONE = { timeZone: "Etc/GMT-1" }; // UTC+1, no daylight saving

describe("lastOwedDay", () => {
  const owed = (at: string, settings: FleetSettings = DEFAULT_FLEET_SETTINGS) =>
    lastOwedDay(UTC_PLUS_ONE, settings, new Date(at));

  it("owes yesterday until the evening reminder, and today from it", () => {
    expect(owed("2026-09-10T07:00:00Z")).toBe("2026-09-09");
    expect(owed("2026-09-10T17:59:59Z")).toBe("2026-09-09");
    // 19:00 in UTC+1 is 18:00 UTC.
    expect(owed("2026-09-10T18:00:00Z")).toBe("2026-09-10");
    expect(owed("2026-09-10T22:59:00Z")).toBe("2026-09-10");
  });

  it("reads the day in the fleet's zone, not the clock's", () => {
    // 23:30 UTC on the 10th is already the 11th in UTC+1, before 19:00.
    expect(owed("2026-09-10T23:30:00Z")).toBe("2026-09-10");
  });

  it("follows the evening hour a manager set, as in force that day", () => {
    const eleven = { ...DEFAULT_FLEET_SETTINGS, missingRevenueRemindAt: 11 * 60 };
    // 10:00 UTC is 11:00 in UTC+1.
    expect(owed("2026-09-10T09:59:00Z", eleven)).toBe("2026-09-09");
    expect(owed("2026-09-10T10:00:00Z", eleven)).toBe("2026-09-10");

    // Changed on the 10th, from the 11th: the 10th keeps 19:00.
    const fromTomorrow: FleetSettings = {
      ...eleven,
      remindersFrom: toBusinessDay("2026-09-11"),
      earlierMissingRevenueRemindAt: 19 * 60,
      earlierOverdueDebtsRemindAt: 19 * 60 + 15,
      earlierFleetAttentionRemindAt: 7 * 60 + 30,
    };
    expect(owed("2026-09-10T10:00:00Z", fromTomorrow)).toBe("2026-09-09");
    expect(owed("2026-09-11T10:00:00Z", fromTomorrow)).toBe("2026-09-11");
  });
});
