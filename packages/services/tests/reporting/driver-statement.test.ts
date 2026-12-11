import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import { createDebt } from "../../src/documents/debts";
import { driverStatement, takingsReceipt } from "../../src/reporting/driver-statement";
import { voidRevenue } from "../../src/documents/revenues";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  putRide,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * The account a manager sends a driver: the days handed over under their
 * name, against what each day asked for, and what is still owed.
 */

const MONDAY = toBusinessDay("2026-09-07");
const TUESDAY = toBusinessDay("2026-09-08");
const FRIDAY = toBusinessDay("2026-09-11");
const TARGET = OPERATION.defaultDailyTarget;

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function riderWithDays() {
  const motorcycle = await createMotorcycle({ number: 3 });
  const driver = await createDriver("Alhazen");
  await db.driver.update({ where: { id: driver.id }, data: { phone: "+000 11 22 33" } });
  await putRide(
    { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: MONDAY },
    manager,
    TODAY,
  );
  await takings(manager, motorcycle.id, MONDAY, TARGET);
  await takings(manager, motorcycle.id, TUESDAY, TARGET / 2, "RAIN");
  return { motorcycle, driver };
}

describe("driverStatement", () => {
  it("lists the driver's days, the total against what they asked, and what is owed", async () => {
    const { driver } = await riderWithDays();
    await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: null,
        driverId: driver.id,
        initialAmount: 20_000,
        contractedOn: TUESDAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    const statement = await driverStatement(manager, driver.id, MONDAY, FRIDAY);

    expect(statement.driver).toEqual({ id: driver.id, name: "Alhazen" });
    expect(statement.fleetName).toBe("Fleet");
    expect(statement.phone).toBe("+000 11 22 33");
    expect(
      statement.days.map((day) => [day.day, day.motorcycleNumber, day.amount, day.reason]),
    ).toEqual([
      [MONDAY, 3, TARGET, null],
      [TUESDAY, 3, TARGET / 2, "RAIN"],
    ]);
    expect(statement.paid).toBe(TARGET + TARGET / 2);
    expect(statement.expected).toBe(2 * TARGET);
    expect(statement.owes?.outstanding).toBe(20_000);
  });

  it("keeps the telephone the manager's", async () => {
    const { driver } = await riderWithDays();
    const partner = await createPartner();
    const statement = await driverStatement(partner, driver.id, MONDAY, FRIDAY);
    expect(statement.phone).toBeNull();
    expect(statement.paid).toBe(TARGET + TARGET / 2);
  });

  it("is a page that does not exist for a driver of another fleet", async () => {
    await expect(
      driverStatement(manager, "00000000-0000-7000-8000-00000000dead", MONDAY, FRIDAY),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("takingsReceipt", () => {
  it("names who handed over what, for which motorcycle and day, and what they still owe", async () => {
    const { driver, motorcycle } = await riderWithDays();
    const revenue = await db.revenue.findFirstOrThrow({
      where: { motorcycleId: motorcycle.id, date: new Date(`${MONDAY}T00:00:00Z`) },
    });

    expect(await takingsReceipt(manager, revenue.id)).toEqual({
      fleetName: "Fleet",
      driverName: "Alhazen",
      phone: "+000 11 22 33",
      amount: TARGET,
      motorcycleNumber: 3,
      day: MONDAY,
      // A short day the manager did not say the driver owes leaves nothing owed.
      owes: null,
    });
    expect(driver.id).toBeDefined();
  });

  it("is nothing for a partner, and nothing once the takings are voided", async () => {
    const { motorcycle } = await riderWithDays();
    const revenue = await db.revenue.findFirstOrThrow({
      where: { motorcycleId: motorcycle.id, date: new Date(`${MONDAY}T00:00:00Z`) },
    });
    expect(await takingsReceipt(await createPartner(), revenue.id)).toBeNull();

    await voidRevenue(revenue.id, "typed twice", manager);
    expect(await takingsReceipt(manager, revenue.id)).toBeNull();
  });
});
