import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { upsertOperatingTerms } from "@mtm/database/owner";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import type { WorkingWeekInput } from "@mtm/domain/validation";
import { revertChange } from "../../src/audit/revert";
import {
  kindOfDay,
  setWorkingWeek,
  weekInForce,
  workingWeeks,
} from "../../src/fleet/working-weeks";
import { performanceReport } from "../../src/reporting/performance";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  db,
  ownerConnectionString,
  resetDatabase,
  restoreSeedWeek,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * The fleet's week, from a day: which weekdays owe the takings, which are the
 * driver's, which the motorcycles rest. The week in force on a day is the
 * latest starting on or before it; a change says from when, so the weeks
 * already worked keep the week they were worked to.
 */

const day = toBusinessDay;
// Monday 7 to Sunday 13 September 2026.
const MONDAY = day("2026-09-07");
const THURSDAY = day("2026-09-10");
const SATURDAY = day("2026-09-12");
const SUNDAY = day("2026-09-13");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});
afterEach(restoreSeedWeek);

/** Six days owed from `startsOn`, Sunday the drivers', with why. */
const sixDays = (startsOn: string, reason = "Saturdays are worked now"): WorkingWeekInput => ({
  startsOn: day(startsOn),
  monday: "DUE",
  tuesday: "DUE",
  wednesday: "DUE",
  thursday: "DUE",
  friday: "DUE",
  saturday: "DUE",
  sunday: "DRIVER",
  reason,
});

describe("the week a test database is seeded with", () => {
  it("is the compiled working days, owed, and the other days the driver's", async () => {
    const [seeded] = await workingWeeks();
    expect(seeded?.kinds).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        OPERATION.workingDays.includes(weekday as never) ? "DUE" : "DRIVER",
      ),
    );
    expect(await kindOfDay(SATURDAY)).toBe("DRIVER");
    expect(await kindOfDay(MONDAY)).toBe("DUE");
  });

  it("is written by the terms' writer into a database with no week, and only then", async () => {
    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    expect(await db.workingWeek.count()).toBe(1);
    expect(await db.auditEvent.count({ where: { entityType: "WorkingWeek" } })).toBe(0);

    await asOwner(`
      BEGIN;
      SELECT set_config('mtm.allow_fixture_truncate', 'on', true);
      TRUNCATE TABLE "working_weeks";
      COMMIT;
    `);
    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    const [written] = await workingWeeks();
    expect(written).toMatchObject({ startsOn: "2000-01-01" });
    expect(written?.kinds[1]).toBe("DUE");
    const created = await db.auditEvent.findMany({ where: { entityType: "WorkingWeek" } });
    expect(created).toMatchObject([{ action: "CREATE", entityId: written!.id, reason: null }]);
  });
});

describe("setting the week from a day", () => {
  it("adds a week in force from that day, and leaves the days before it alone", async () => {
    const { id } = await setWorkingWeek(sixDays("2026-09-10"), manager);

    expect(await kindOfDay(SATURDAY)).toBe("DUE");
    expect(await kindOfDay(day("2026-09-05"))).toBe("DRIVER");
    expect((await weekInForce(THURSDAY)).id).toBe(id);
    expect((await workingWeeks()).map((week) => week.startsOn)).toEqual([
      "2026-09-10",
      "2000-01-01",
    ]);
    expect((await trailOf("WorkingWeek", id)).map((event) => [event.action, event.reason])).toEqual(
      [["CREATE", "Saturdays are worked now"]],
    );
  });

  it("corrects the week from the same day in place, and writes nothing when nothing changes", async () => {
    const { id } = await setWorkingWeek(sixDays("2026-09-10"), manager);
    const again = await setWorkingWeek(
      { ...sixDays("2026-09-10", "Sundays rest"), sunday: "REST" },
      manager,
    );
    expect(again.id).toBe(id);
    expect(await kindOfDay(SUNDAY)).toBe("REST");
    await setWorkingWeek({ ...sixDays("2026-09-10", "same again"), sunday: "REST" }, manager);

    const trail = await trailOf("WorkingWeek", id);
    expect(trail.map((event) => [event.action, event.reason])).toEqual([
      ["CREATE", "Saturdays are worked now"],
      ["UPDATE", "Sundays rest"],
    ]);
    await revertChange(trail[1]!.id, "Sundays are the drivers' again", manager);
    expect(await kindOfDay(SUNDAY)).toBe("DRIVER");
  });

  it("asks why, and is a manager's to set", async () => {
    await expect(setWorkingWeek(sixDays("2026-09-10", " "), manager)).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    await expect(
      setWorkingWeek(sixDays("2026-09-10"), await createPartner()),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await db.workingWeek.count()).toBe(1);
  });

  it("is read by the figures day by day across a change in the middle of a range", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await createRider(motorcycle.id);
    await setWorkingWeek(sixDays("2026-09-10"), manager);

    // Monday to Friday owed under the first week, the Saturday under the new one.
    const { overall } = await performanceReport(MONDAY, SUNDAY);
    expect(overall).toMatchObject({ operableDays: 6, unrecordedDays: 6, grossTarget: 36_000 });
  });
});
