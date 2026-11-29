import { beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { DEFAULT_FLEET_SETTINGS, reminderTimesOn, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import type { Actor } from "../../src/shared/actor";
import {
  fleetSettings,
  fleetSettingsForDisplay,
  resetFleetSettingsCache,
  restoreFleetSettings,
  setFleetSettingsClockForTests,
  updateFleetSettings,
} from "../../src/shared/fleet-settings";
import { OPERATING_TERMS_CACHE_TTL_MS } from "../../src/shared/terms";
import { createManager, createPartner, db, resetDatabase, trailOf } from "../support/helpers";

/**
 * What a manager tunes: one row, read once per request and edited from
 * Settings with a reason, each change on the trail and revertible. The
 * reminder hours are dated: a change made today applies from tomorrow.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** Noon in UTC+1 on 27 September 2026: the fleet's day is the 27th. */
const NOON = new Date("2026-09-27T11:00:00Z");
const TODAY = toBusinessDay("2026-09-27");
const TOMORROW = toBusinessDay("2026-09-28");

describe("the settings a manager tunes", () => {
  it("start as the migration wrote them: the figures the code held", async () => {
    expect(await fleetSettings()).toEqual(DEFAULT_FLEET_SETTINGS);
  });

  it("change with a reason, on the trail with the row before and after", async () => {
    const saved = await updateFleetSettings(
      {
        paperWarningDays: 45,
        expectedPaperKinds: ["INSURANCE", "ROAD_TAX"],
        taskSoonDays: 3,
        reason: "a longer look ahead",
      },
      manager,
      NOON,
    );
    expect(saved).toMatchObject({
      paperWarningDays: 45,
      expectedPaperKinds: ["INSURANCE", "ROAD_TAX"],
      taskSoonDays: 3,
      // What the form did not send is left as it was.
      debtSoonDays: DEFAULT_FLEET_SETTINGS.debtSoonDays,
    });
    const [event] = await trailOf("FleetSettings", LEGACY_FLEET_ID);
    expect(event).toMatchObject({
      action: "UPDATE",
      reason: "a longer look ahead",
      actor: { id: manager.id },
      before: { paperWarningDays: 30, expectedPaperKinds: ["INSURANCE"] },
      after: { paperWarningDays: 45, expectedPaperKinds: ["INSURANCE", "ROAD_TAX"] },
    });
  });

  it("apply a new reminder hour from tomorrow, and keep today's", async () => {
    const saved = await updateFleetSettings(
      { missingRevenueRemindAt: 20 * 60 + 30, reason: "drivers come back later" },
      manager,
      NOON,
    );
    expect(saved.remindersFrom).toBe(TOMORROW);
    expect(reminderTimesOn(saved, TODAY).missingRevenue).toBe(19 * 60);
    expect(reminderTimesOn(saved, TOMORROW).missingRevenue).toBe(20 * 60 + 30);

    const row = await db.fleetSettings.findFirstOrThrow();
    expect(row.remindersFrom?.toISOString()).toBe("2026-09-28T00:00:00.000Z");
    expect(row.earlierMissingRevenueRemindAt).toBe(19 * 60);
    expect(row.earlierOverdueDebtsRemindAt).toBe(19 * 60 + 15);
  });

  it("refuse a figure out of bounds on its field, and write nothing", async () => {
    await expect(
      updateFleetSettings(
        { catchUpDays: 0, completenessPoorFrom: 99, reason: "too far" },
        manager,
        NOON,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "validation.settingOutOfRange",
      params: { field: "catchUpDays" },
    });
    await expect(
      updateFleetSettings({ defaultLocale: "de", reason: "Deutsch" }, manager, NOON),
    ).rejects.toMatchObject({ params: { field: "defaultLocale" } });
    expect(
      await db.auditEvent.count({
        where: { entityType: "FleetSettings", action: { in: ["UPDATE", "REVERT"] } },
      }),
    ).toBe(0);
  });

  it("need a reason, and a manager", async () => {
    await expect(
      updateFleetSettings({ taskSoonDays: 3, reason: "  " }, manager, NOON),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });
    const partner = await createPartner();
    await expect(
      updateFleetSettings({ taskSoonDays: 3, reason: "sooner" }, partner, NOON),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
  });

  it("are put back by a revert, the hours again from tomorrow", async () => {
    await updateFleetSettings(
      { targetMetRate: 90, fleetAttentionRemindAt: 6 * 60, reason: "stricter" },
      manager,
      NOON,
    );
    const [update] = await trailOf("FleetSettings", LEGACY_FLEET_ID);
    await revertChange(update!.id, "back as it was", manager, NOON);

    const live = await fleetSettings();
    expect(live.targetMetRate).toBe(85);
    // Back to the hour already in force today: the change not yet in force is
    // withdrawn.
    expect(live.fleetAttentionRemindAt).toBe(7 * 60 + 30);
    expect(live.remindersFrom).toBeNull();
    const actions = (await trailOf("FleetSettings", LEGACY_FLEET_ID))
      .map((event) => event.action)
      .filter((action) => action !== "CREATE");
    expect(actions).toEqual(["UPDATE", "REVERT"]);
  });

  it("leave a figure as it is when the change being reverted is older than the figure", async () => {
    await updateFleetSettings(
      { repairBillDays: 45, taskSoonDays: 3, reason: "the garage bills late" },
      manager,
      NOON,
    );
    // The row as the trail kept it before `repairBillDays` and
    // `expectedDriverPaperKinds` were columns.
    const {
      repairBillDays: _unknownThen,
      remindersFrom: _from,
      expectedDriverPaperKinds: _norThen,
      ...older
    } = DEFAULT_FLEET_SETTINGS;
    await restoreFleetSettings({
      id: LEGACY_FLEET_ID,
      snapshot: { ...older, expectedPaperKinds: [...older.expectedPaperKinds] },
      reason: "back as it was",
      actor: manager,
      today: TODAY,
    });
    expect(await fleetSettings()).toMatchObject({
      taskSoonDays: 7,
      repairBillDays: 45,
      expectedDriverPaperKinds: ["LICENCE"],
    });

    // A change made since holds the figure, and its revert puts it back.
    const [update] = (await trailOf("FleetSettings", LEGACY_FLEET_ID)).filter(
      (event) => event.action === "UPDATE",
    );
    await revertChange(update!.id, "thirty days after all", manager, NOON);
    expect((await fleetSettings()).repairBillDays).toBe(30);
  });

  it("are the defaults on a screen when the row cannot be read, and a refusal elsewhere", async () => {
    expect((await fleetSettingsForDisplay()).catchUpDays).toBe(21);
    resetFleetSettingsCache();
    vi.spyOn(db.fleetSettings, "findUnique").mockRejectedValueOnce(new Error("connection lost"));
    expect(await fleetSettingsForDisplay()).toEqual(DEFAULT_FLEET_SETTINGS);

    // A database whose migration never wrote the row says so, by name.
    resetFleetSettingsCache();
    vi.spyOn(db.fleetSettings, "findUnique").mockResolvedValueOnce(null);
    await expect(fleetSettings()).rejects.toThrow(/settings are not stored/);
  });

  it("are read again after the soft cache TTL, so a worker sees Settings", async () => {
    expect((await fleetSettings()).catchUpDays).toBe(21);
    await db.fleetSettings.update({
      where: { fleetId: LEGACY_FLEET_ID },
      data: { catchUpDays: 14 },
    });
    expect((await fleetSettings()).catchUpDays).toBe(21);

    const started = Date.now();
    setFleetSettingsClockForTests(() => started + OPERATING_TERMS_CACHE_TTL_MS + 1);
    expect((await fleetSettings()).catchUpDays).toBe(14);
    resetFleetSettingsCache();
  });
});
