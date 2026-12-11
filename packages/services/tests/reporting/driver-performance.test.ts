import { beforeEach, describe, expect, it } from "vitest";

import { createDebt } from "../../src/documents/debts";
import { driverPerformance } from "../../src/reporting/driver-performance";
import { recordRevenue } from "../../src/documents/revenues";
import {
  createDriver,
  createManager,
  createMotorcycle,
  mutationId,
  resetDatabase,
  takings,
  putRide,
} from "../support/helpers";
import { OPERATION, addDays, dayOfWeek, toBusinessDay, type BusinessDay } from "@mtm/domain";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * What each driver brings in, read from the days they handed over.
 */

const MONDAY = toBusinessDay("2026-09-07");
const TUESDAY = toBusinessDay("2026-09-08");
const WEDNESDAY = toBusinessDay("2026-09-09");
const THURSDAY = toBusinessDay("2026-09-10");
const FRIDAY = toBusinessDay("2026-09-11");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function nothing(
  motorcycleId: string,
  date: BusinessDay,
  reason: "DRIVER_ABSENT" | "GRANTED_DAY",
) {
  await recordRevenue(
    { clientMutationId: mutationId(), motorcycleId, date, amount: 0, type: "NONE", reason },
    manager,
  );
}

describe("performance by driver", () => {
  it("counts each driver's days the way the fleet's are counted, largest takings first", async () => {
    const first = await createMotorcycle({ number: 1 });
    const second = await createMotorcycle({ number: 2 });
    const alhazen = await createDriver("Alhazen");
    const bhaskara = await createDriver("Bhaskara");
    await putRide(
      { motorcycleId: first.id, driverId: alhazen.id, startsOn: MONDAY },
      manager,
      TODAY,
    );
    await putRide(
      { motorcycleId: second.id, driverId: bhaskara.id, startsOn: MONDAY },
      manager,
      TODAY,
    );

    await takings(manager, first.id, MONDAY, 6_000);
    await takings(manager, first.id, TUESDAY, 3_000, "RAIN");
    await nothing(first.id, WEDNESDAY, "DRIVER_ABSENT");
    // Granted: not a day the driver was expected to bring anything in.
    await nothing(first.id, THURSDAY, "GRANTED_DAY");
    await takings(manager, second.id, MONDAY, 6_000);
    await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: null,
        driverId: alhazen.id,
        initialAmount: 20_000,
        contractedOn: TUESDAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    const rows = await driverPerformance(MONDAY, FRIDAY);

    expect(rows.map((row) => row.driver.name)).toEqual(["Alhazen", "Bhaskara"]);
    expect(rows[0]).toEqual({
      driver: { id: alhazen.id, name: "Alhazen" },
      daysWorked: 2,
      daysWithoutTakings: 2,
      daysWithoutTakingsByReason: [
        { reason: "DRIVER_ABSENT", days: 1 },
        { reason: "GRANTED_DAY", days: 1 },
      ],
      absences: 1,
      actual: 9_000,
      adjustedTarget: 18_000,
      adjustedRate: 50,
      advances: {
        outstanding: 20_000,
        count: 1,
        advances: [expect.objectContaining({ outstanding: 20_000 })],
      },
    });
    expect(rows[1]).toMatchObject({
      driver: { id: bhaskara.id },
      daysWorked: 1,
      daysWithoutTakings: 0,
      actual: 6_000,
      adjustedTarget: 6_000,
      adjustedRate: 100,
      advances: null,
    });

    // One driver's page reads that driver's days alone, and finds the same row.
    expect(await driverPerformance(MONDAY, FRIDAY, { driverId: alhazen.id })).toEqual([rows[0]]);
  });

  it("gives a day nobody was assigned to nobody, and a driver who has left their days", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const driver = await createDriver("Chandrasekhar");
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        startsOn: MONDAY,
        endsOn: TUESDAY,
      },
      manager,
      TODAY,
    );
    await takings(manager, motorcycle.id, MONDAY, 6_000);
    // Wednesday: nobody on the motorcycle.
    await takings(manager, motorcycle.id, WEDNESDAY, 6_000);

    const rows = await driverPerformance(MONDAY, FRIDAY);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ driver: { id: driver.id }, actual: 6_000, daysWorked: 1 });
  });

  it("has nothing to say for a period with no takings", async () => {
    expect(await driverPerformance(MONDAY, FRIDAY)).toEqual([]);
  });
});

describe("a day nobody expected work on", () => {
  it("counts the driver's takings as collected, with no target and no day worked", async () => {
    const motorcycle = await createMotorcycle({ number: 1 });
    const driver = await createDriver("Fibonacci");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: MONDAY },
      manager,
      TODAY,
    );
    await takings(manager, motorcycle.id, MONDAY, 6_000);
    // A day of that week the fleet rests on (its terms say which); the driver
    // came in all the same.
    const rest = [1, 2, 3, 4, 5, 6]
      .map((offset) => addDays(MONDAY, offset))
      .find((day) => !OPERATION.workingDays.includes(dayOfWeek(day)))!;
    await takings(manager, motorcycle.id, rest, 4_000, "RAIN");

    const [row] = await driverPerformance(MONDAY, rest);
    expect(row).toMatchObject({
      actual: 10_000,
      adjustedTarget: 6_000,
      daysWorked: 1,
      daysWithoutTakings: 0,
    });
  });
});
