import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import {
  OPERATION,
  addDays,
  businessDayToDate,
  toBusinessDay,
  type BusinessDay,
} from "@mtm/domain";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { setWorkingWeek } from "../../src/fleet/working-weeks";
import { daysToRecord } from "../../src/reporting/days-to-record";
import { todayOverview } from "../../src/reporting/performance";
import { resetFleetSettingsCache } from "../../src/shared/fleet-settings";
import {
  createManager,
  createMotorcycle,
  createRider,
  db,
  mutationId,
  resetDatabase,
  restoreSeedWeek,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Which days are still waiting for an entry.
 *
 * The seeded operation works Monday to Friday, so the window below is chosen to
 * span a weekend: a Saturday nobody entered is not a gap, and reporting it as
 * one would train the manager to ignore the list.
 */

// Monday 7 to Sunday 13 September 2026.
const MONDAY = toBusinessDay("2026-09-07");
const TUESDAY = toBusinessDay("2026-09-08");
const FRIDAY = toBusinessDay("2026-09-11");
const SUNDAY = toBusinessDay("2026-09-13");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function record(motorcycleId: string, date: BusinessDay, amount: number): Promise<void> {
  await recordRevenue(
    {
      clientMutationId: mutationId(),
      motorcycleId,
      date,
      amount,
      type: amount > 0 ? "FULL_DAY" : "NONE",
      reason: amount > 0 ? null : "RAIN",
      note: null,
    },
    manager,
  );
}

/** A motorcycle somebody rides: its days are due, and one without its takings is missing. */
async function ridden(motorcycle: Parameters<typeof createMotorcycle>[0]) {
  const created = await createMotorcycle(motorcycle);
  await createRider(created.id);
  return created;
}

/** The days still to record over `days` days ending on `today`, as Today lists them. */
async function missingOver(today: BusinessDay, days: number) {
  return daysToRecord(addDays(today, -days), today);
}

describe("the catch-up list", () => {
  it("reports the working days only", async () => {
    await ridden({ number: 1, enteredServiceOn: MONDAY });

    const missing = await missingOver(SUNDAY, 6);

    expect(missing.map((row) => row.day)).toEqual([
      MONDAY,
      TUESDAY,
      "2026-09-09",
      "2026-09-10",
      FRIDAY,
    ]);
  });

  it("counts a recorded day as covered, whatever it says", async () => {
    const motorcycle = await ridden({ number: 1, enteredServiceOn: MONDAY });
    await record(motorcycle.id, MONDAY, OPERATION.defaultDailyTarget);
    await record(motorcycle.id, TUESDAY, 0);

    expect(await missingOver(TUESDAY, 1)).toEqual([]);
  });

  it("counts a voided day as missing again", async () => {
    // Voiding is how a mistake is corrected, and the day goes back to needing
    // an entry — otherwise a wrong figure could be removed and never replaced.
    const motorcycle = await ridden({ number: 1, enteredServiceOn: MONDAY });
    await record(motorcycle.id, MONDAY, OPERATION.defaultDailyTarget);
    const revenue = await db.revenue.findFirstOrThrow({ where: { motorcycleId: motorcycle.id } });
    await voidRevenue(revenue.id, "entered on the wrong bike", manager);

    expect(await missingOver(MONDAY, 0)).toEqual([
      { day: MONDAY, operable: 1, recorded: 0, missing: 1 },
    ]);
  });

  it("ignores a motorcycle that had not entered service yet", async () => {
    await ridden({ number: 1, enteredServiceOn: FRIDAY });

    expect(await missingOver(FRIDAY, 4)).toEqual([
      { day: FRIDAY, operable: 1, recorded: 0, missing: 1 },
    ]);
  });

  it("ignores a motorcycle that has left the fleet", async () => {
    const motorcycle = await ridden({ number: 1, enteredServiceOn: MONDAY });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { leftServiceOn: businessDayToDate(MONDAY), status: "SOLD" },
    });

    expect(await missingOver(FRIDAY, 4)).toEqual([
      { day: MONDAY, operable: 1, recorded: 0, missing: 1 },
    ]);
  });

  it("keeps only the days something is still owed on", async () => {
    const first = await ridden({ number: 1, enteredServiceOn: MONDAY });
    await ridden({ number: 2, enteredServiceOn: MONDAY });
    await record(first.id, MONDAY, OPERATION.defaultDailyTarget);

    expect(await missingOver(TUESDAY, 1)).toEqual([
      { day: MONDAY, operable: 2, recorded: 1, missing: 1 },
      { day: TUESDAY, operable: 2, recorded: 0, missing: 2 },
    ]);
  });
});

describe("what is not missing", () => {
  it("leaves out a motorcycle nobody rides, or one at the garage: neither owes an entry", async () => {
    await createMotorcycle({ number: 1, enteredServiceOn: MONDAY });
    const atTheGarage = await ridden({ number: 2, enteredServiceOn: MONDAY });
    await db.motorcycleStandDown.create({
      data: {
        motorcycleId: atTheGarage.id,
        startsOn: businessDayToDate(TUESDAY),
        reason: "REPAIR",
      },
    });

    expect(await missingOver(FRIDAY, 4)).toEqual([
      { day: MONDAY, operable: 1, recorded: 0, missing: 1 },
    ]);
  });

  it("counts today missing from the evening reminder's hour, not from the morning", async () => {
    // Thursday 10 September; 19:00 in UTC+1 is 18:00 UTC.
    const thursday = toBusinessDay("2026-09-10");
    await ridden({ number: 1, enteredServiceOn: thursday });
    const at = async (instant: string) =>
      (await daysToRecord(addDays(thursday, -3), thursday, new Date(instant))).map(
        (row) => row.day,
      );

    expect(await at("2026-09-10T17:59:00Z")).toEqual([]);
    expect(await at("2026-09-10T18:00:00Z")).toEqual([thursday]);

    // The hour is the one Settings gives the evening reminder: 17:00 there.
    await db.fleetSettings.update({
      where: { fleetId: LEGACY_FLEET_ID },
      data: { missingRevenueRemindAt: 17 * 60 },
    });
    resetFleetSettingsCache();
    expect(await at("2026-09-10T15:59:00Z")).toEqual([]);
    expect(await at("2026-09-10T16:00:00Z")).toEqual([thursday]);
  });
});

describe("the week on the Today screen", () => {
  afterEach(restoreSeedWeek);

  it("follows the week in force: a day made the driver's leaves the strip", async () => {
    await ridden({ number: 1, enteredServiceOn: MONDAY });
    await setWorkingWeek(
      {
        startsOn: toBusinessDay("2026-09-01"),
        monday: "DUE",
        tuesday: "DUE",
        wednesday: "REST",
        thursday: "DUE",
        friday: "DUE",
        saturday: "DUE",
        sunday: "DRIVER",
        reason: "Wednesdays off, Saturdays worked",
      },
      manager,
    );
    const { days } = await todayOverview(MONDAY, toBusinessDay("2026-09-18"));
    expect(days.map((entry) => entry.day)).toEqual([
      MONDAY,
      TUESDAY,
      "2026-09-10",
      FRIDAY,
      "2026-09-12",
    ]);
  });

  it("covers the week of the day shown, whatever the catch-up window", async () => {
    const first = await ridden({ number: 1, enteredServiceOn: MONDAY });
    await ridden({ number: 2, enteredServiceOn: MONDAY });
    await record(first.id, FRIDAY, OPERATION.defaultDailyTarget);

    const { week } = await todayOverview(FRIDAY, FRIDAY);

    expect(week).toMatchObject({ from: MONDAY, to: SUNDAY, actual: OPERATION.defaultDailyTarget });
  });

  it("names every working day of the week, with what each one has recorded", async () => {
    // The strip under the day's title: one link per working day, whether or
    // not anything was owed on it, so a day with nothing in service still
    // has its place. Two motorcycles from Tuesday: Monday expects nothing,
    // Tuesday is half recorded, Wednesday is complete, the rest is empty.
    const first = await ridden({ number: 1, enteredServiceOn: TUESDAY });
    const second = await ridden({ number: 2, enteredServiceOn: TUESDAY });
    await record(first.id, TUESDAY, OPERATION.defaultDailyTarget);
    await record(first.id, toBusinessDay("2026-09-09"), OPERATION.defaultDailyTarget);
    await record(second.id, toBusinessDay("2026-09-09"), 0);

    const { days } = await todayOverview(FRIDAY, toBusinessDay("2026-09-10"));

    expect(days).toEqual([
      { day: MONDAY, recorded: 0, expected: 0, state: "EMPTY", owed: true },
      { day: TUESDAY, recorded: 1, expected: 2, state: "PARTIAL", owed: true },
      { day: toBusinessDay("2026-09-09"), recorded: 2, expected: 2, state: "COMPLETE", owed: true },
      { day: toBusinessDay("2026-09-10"), recorded: 0, expected: 2, state: "EMPTY", owed: true },
      // After the fleet's today: drawn, but nothing can be recorded on it yet.
      { day: FRIDAY, recorded: 0, expected: 2, state: "FUTURE", owed: true },
    ]);
  });

  it("keeps the day on screen when the week does not make it due", async () => {
    await ridden({ number: 1, enteredServiceOn: MONDAY });
    // Saturday is the drivers' in the seeded week: shown, it has its cell.
    const saturday = toBusinessDay("2026-09-12");
    const { days } = await todayOverview(saturday, toBusinessDay("2026-09-18"));
    expect(days.at(-1)).toEqual({
      day: saturday,
      recorded: 0,
      expected: 0,
      state: "EMPTY",
      owed: false,
    });
    expect(days.filter((entry) => !entry.owed)).toHaveLength(1);
  });

  it("follows the week of the day shown, not the fleet's today", async () => {
    // A Monday caught up on from the Friday after: the strip is that week's.
    await ridden({ number: 1, enteredServiceOn: MONDAY });
    const { days } = await todayOverview(MONDAY, toBusinessDay("2026-09-18"));
    expect(days.map((entry) => entry.day)).toEqual([
      MONDAY,
      TUESDAY,
      "2026-09-09",
      "2026-09-10",
      FRIDAY,
    ]);
  });
});
