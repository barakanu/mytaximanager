import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, toBusinessDay, type BusinessDay } from "@mtm/domain";

import { recordExpense } from "../../src/documents/expenses";
import { recordRevenue } from "../../src/documents/revenues";
import { setWorkingWeek } from "../../src/fleet/working-weeks";

import { accountBalances } from "../../src/ledger/balances";
import { weekStatement } from "../../src/reporting/week";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createRider,
  db,
  mutationId,
  resetDatabase,
  restoreSeedWeek,
  takings,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * The week as the manager reports it, motorcycle by day.
 *
 * The seeded operation works Monday to Friday. The week below — Monday 7 to
 * Sunday 13 September 2026 — is well in the past, so its figures cannot
 * depend on the day the suite runs.
 */

const MONDAY = toBusinessDay("2026-09-07");
const TUESDAY = toBusinessDay("2026-09-08");
const WEDNESDAY = toBusinessDay("2026-09-09");
const THURSDAY = toBusinessDay("2026-09-10");
const FRIDAY = toBusinessDay("2026-09-11");
const SATURDAY = toBusinessDay("2026-09-12");
const SUNDAY = toBusinessDay("2026-09-13");
/** The fleet's today for these reports: after the week, so it reads as finished. */
const TODAY = toBusinessDay("2026-09-25");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** A day recorded with nothing in, and the reason. */
async function nothing(motorcycleId: string, date: BusinessDay, reason: "RAIN" | "DRIVER_ABSENT") {
  await recordRevenue(
    { clientMutationId: mutationId(), motorcycleId, date, amount: 0, type: "NONE", reason },
    manager,
  );
}

async function expense(date: BusinessDay, amount: number, category: "FUEL" | "ACQUISITION") {
  await recordExpense(
    {
      clientMutationId: mutationId(),
      date,
      category,
      amount,
      account: "CASH",
      motorcycleId: null,
      description: category,
      supplier: null,
    },
    manager,
  );
}

/** The motorcycle-days the week still has to record, all told (`daysToRecord`). */
function motorcycleDaysToRecord(week: { daysToRecord: readonly { missing: number }[] }): number {
  return week.daysToRecord.reduce((sum, entry) => sum + entry.missing, 0);
}

describe("the week's grid", () => {
  it("lays the week out motorcycle by day, and tells a day not entered from a day with nothing in", async () => {
    const first = await createMotorcycle({ number: 1 });
    // On the road from the Wednesday only.
    const second = await createMotorcycle({ number: 2, enteredServiceOn: WEDNESDAY });
    const driver = await createDriver("Alhazen");
    await putRide(
      { motorcycleId: first.id, driverId: driver.id, startsOn: MONDAY },
      manager,
      TODAY,
    );

    await takings(manager, first.id, MONDAY, 6_000);
    await takings(manager, first.id, TUESDAY, 3_000, "RAIN");
    await nothing(first.id, WEDNESDAY, "RAIN");
    // Thursday: nothing entered at all.
    await takings(manager, first.id, FRIDAY, 6_000);
    // Wednesday: nothing entered for the second motorcycle either.
    await takings(manager, second.id, THURSDAY, 6_000);
    await takings(manager, second.id, FRIDAY, 6_000);
    await expense(TUESDAY, 2_500, "FUEL");
    // Capital, not a cost of the week.
    await expense(TUESDAY, 500_000, "ACQUISITION");

    const week = await weekStatement(MONDAY, TODAY);

    expect(week.from).toBe(MONDAY);
    expect(week.to).toBe(SUNDAY);
    expect(week.days).toEqual([MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY]);
    expect(week.rows.map((row) => row.motorcycle.number)).toEqual([1, 2]);

    const [one, two] = week.rows;
    expect(one?.rider).toEqual({ id: driver.id, name: "Alhazen" });
    expect(one?.days.map((cell) => cell.state)).toEqual([
      "RECORDED",
      "RECORDED",
      "NONE",
      "MISSING",
      "RECORDED",
    ]);
    expect(one?.days.map((cell) => cell.amount)).toEqual([6_000, 3_000, 0, 0, 6_000]);
    expect(one?.days[1]?.reason).toBe("RAIN");
    expect(one?.days[2]?.reason).toBe("RAIN");
    expect(one?.days[3]?.revenueId).toBeNull();
    expect(one?.days[0]?.revenueId).toMatch(/[0-9a-f-]{36}/);
    expect(one).toMatchObject({
      total: 15_000,
      daysWorked: 3,
      operableDays: 5,
      adjustedTarget: 30_000,
      adjustedRate: 50,
    });

    // Nobody rides the second: its Wednesday owed the target with no driver on
    // duty, a loss nobody had to type rather than a day not entered.
    expect(two?.rider).toBeNull();
    expect(two?.days.map((cell) => cell.state)).toEqual([
      "NOT_IN_SERVICE",
      "NOT_IN_SERVICE",
      "NO_DRIVER",
      "RECORDED",
      "RECORDED",
    ]);
    expect(two).toMatchObject({ total: 12_000, daysWorked: 2, operableDays: 3 });
    // The grid's foot: each column across the fleet, adding up to the week.
    expect(week.dayTotals).toEqual([6_000, 3_000, 0, 6_000, 12_000]);

    expect(week).toMatchObject({
      actual: 27_000,
      adjustedTarget: 48_000,
      expenses: 2_500,
      net: 24_500,
      // Four full days, each setting the default share aside.
      maintenanceSetAside: 4_000,
      previous: null,
    });
    // Cash in hand and the fund, as the books stood at the Sunday: the two
    // figures the Friday WhatsApp message carries beside the week's result.
    expect(week.cash).toEqual(await accountBalances(SUNDAY));
    expect(week.cash.maintenanceFund).toBe(4_000);
    expect(week.expensesByCategory).toEqual([{ category: "FUEL", total: 2_500, count: 1 }]);
    expect(motorcycleDaysToRecord(week)).toBe(1);
  });

  it("gives a day off that brought money in a column of its own", async () => {
    const first = await createMotorcycle({ number: 1 });
    await createMotorcycle({ number: 2 });
    await takings(manager, first.id, SATURDAY, 4_000, "INCIDENT");

    const week = await weekStatement(MONDAY, TODAY);

    expect(week.days).toEqual([MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY]);
    const [one, two] = week.rows;
    expect(one?.days[5]).toMatchObject({ day: SATURDAY, state: "RECORDED", amount: 4_000 });
    expect(one?.total).toBe(4_000);
    expect(one?.days.reduce((sum, cell) => sum + cell.amount, 0)).toBe(one?.total);
    expect(week.dayTotals[5]).toBe(4_000);
    // Nothing was owed for the Saturday: not missing, not idle.
    expect(two?.days[5]).toMatchObject({ day: SATURDAY, state: "NOT_IN_SERVICE" });
    expect(week.actual).toBe(4_000);
  });

  it("compares with the same days a week earlier", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await takings(manager, motorcycle.id, addDays(MONDAY, -7), 6_000);
    await expense(addDays(TUESDAY, -7), 1_000, "FUEL");
    await takings(manager, motorcycle.id, MONDAY, 5_000, "RAIN");

    const week = await weekStatement(MONDAY, TODAY);

    expect(week.previous).toEqual({ actual: 6_000, expenses: 1_000, net: 5_000 });
  });

  it("opens on the Monday whichever day of the week is asked for", async () => {
    await createMotorcycle({ number: 1 });
    const week = await weekStatement(THURSDAY, TODAY);
    expect(week.from).toBe(MONDAY);
    expect(week.to).toBe(SUNDAY);
  });

  it("stops at today for the week under way, and marks the days still ahead", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await createRider(motorcycle.id);
    await takings(manager, motorcycle.id, WEDNESDAY, 6_000);

    const week = await weekStatement(WEDNESDAY, WEDNESDAY);

    expect(week.from).toBe(MONDAY);
    expect(week.to).toBe(WEDNESDAY);
    expect(week.rows[0]?.days.map((cell) => [cell.day, cell.state])).toEqual([
      [MONDAY, "MISSING"],
      [TUESDAY, "MISSING"],
      [WEDNESDAY, "RECORDED"],
      [THURSDAY, "AHEAD"],
      [FRIDAY, "AHEAD"],
    ]);
    // A day that has not happened owes nothing and is not counted as missing.
    expect(motorcycleDaysToRecord(week)).toBe(2);
    expect(week.adjustedTarget).toBe(3 * 6_000);
  });

  it("counts takings brought in on a weekend without owing the target for that day", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await createRider(motorcycle.id);
    await takings(manager, motorcycle.id, SATURDAY, 6_000);

    const week = await weekStatement(SATURDAY, SATURDAY);

    expect(week.to).toBe(SATURDAY);
    expect(week.days).toEqual([MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY]);
    expect(week.rows[0]?.days.at(-1)).toMatchObject({ day: SATURDAY, state: "RECORDED" });
    expect(week.actual).toBe(6_000);
    // The five working days were owed, and none was recorded.
    expect(motorcycleDaysToRecord(week)).toBe(5);
    expect(week.adjustedTarget).toBe(5 * 6_000);
  });

  it("says a motorcycle at the garage was off the road, and asks nothing of it", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await createRider(motorcycle.id);
    await db.motorcycleStandDown.create({
      data: {
        motorcycleId: motorcycle.id,
        startsOn: businessDayToDate(WEDNESDAY),
        endsOn: businessDayToDate(THURSDAY),
        reason: "REPAIR",
      },
    });

    const week = await weekStatement(MONDAY, TODAY);

    expect(week.rows[0]?.days.map((cell) => [cell.state, cell.standDown])).toEqual([
      ["MISSING", null],
      ["MISSING", null],
      ["STOOD_DOWN", "REPAIR"],
      ["STOOD_DOWN", "REPAIR"],
      ["MISSING", null],
    ]);
    // Out of the target, and not a day nobody entered.
    expect(motorcycleDaysToRecord(week)).toBe(3);
    expect(week.adjustedTarget).toBe(3 * 6_000);
  });

  it("leaves out a motorcycle that was neither expected nor recorded that week", async () => {
    await createMotorcycle({ number: 1 });
    // Not yet on the road that week.
    await createMotorcycle({ number: 2, enteredServiceOn: addDays(SUNDAY, 1) });
    const week = await weekStatement(MONDAY, TODAY);
    expect(week.rows.map((row) => row.motorcycle.number)).toEqual([1]);
  });
});

describe("the week's grid under a week of the fleet's own", () => {
  afterEach(restoreSeedWeek);

  it("takes its columns and what was owed from the week in force, changed mid-week", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    await createRider(motorcycle.id);
    // From the Thursday, Saturdays are worked and Fridays rest.
    await setWorkingWeek(
      {
        startsOn: THURSDAY,
        monday: "DUE",
        tuesday: "DUE",
        wednesday: "DUE",
        thursday: "DUE",
        friday: "REST",
        saturday: "DUE",
        sunday: "DRIVER",
        reason: "Friday is market day",
      },
      manager,
    );

    const week = await weekStatement(MONDAY, TODAY);

    expect(week.days).toEqual([MONDAY, TUESDAY, WEDNESDAY, THURSDAY, SATURDAY]);
    expect(week.rows[0]?.days.every((cell) => cell.state === "MISSING")).toBe(true);
    expect(motorcycleDaysToRecord(week)).toBe(5);
    expect(week.adjustedTarget).toBe(5 * 6_000);
  });
});
