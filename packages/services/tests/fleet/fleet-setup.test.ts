import { beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { addDays, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { ridersOn } from "../../src/fleet/assignments";
import { upsertDriver } from "../../src/fleet/drivers";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  resetDatabase,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * Setting the fleet up in one step: a motorcycle with the driver who takes it,
 * a driver with the motorcycle they take.
 *
 * Each is one transaction. Either both the record and its assignment are
 * written, or neither is — a motorcycle registered without the rider the
 * manager named on it is a set-up they have to notice and finish by hand.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const motorcycle = (overrides: Partial<Parameters<typeof upsertMotorcycle>[0]> = {}) => ({
  number: 1,
  make: "Test",
  model: null,
  plate: null,
  status: "ACTIVE" as const,
  acquiredOn: toBusinessDay("2026-01-01"),
  enteredServiceOn: toBusinessDay("2026-01-05"),
  leftServiceOn: null,
  purchasePrice: 500_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  notes: null,
  ...overrides,
});

const driver = (overrides: Partial<Parameters<typeof upsertDriver>[0]> = {}) => ({
  name: "Emmy Noether",
  phone: null,
  hasLicence: true,
  status: "ACTIVE" as const,
  joinedOn: toBusinessDay("2026-02-01"),
  leftOn: null,
  notes: null,
  ...overrides,
});

async function assignmentsOf(where: { motorcycleId: string } | { driverId: string }) {
  const rows = await db.assignment.findMany({ where, orderBy: { startsOn: "asc" } });
  return rows.map((row) => ({
    motorcycleId: row.motorcycleId,
    driverId: row.driverId,
    startsOn: dateToBusinessDay(row.startsOn),
    endsOn: row.endsOn ? dateToBusinessDay(row.endsOn) : null,
  }));
}

describe("a motorcycle added with its first rider", () => {
  it("puts the rider on it from the day it entered service, in one write", async () => {
    const rider = await createDriver("Lise Meitner");
    const today = TODAY;

    await upsertMotorcycle(motorcycle({ number: 7, riderId: rider.id }), manager, TODAY);

    const stored = await db.motorcycle.findUniqueOrThrow({
      where: { fleetId_number: { fleetId: LEGACY_FLEET_ID, number: 7 } },
    });
    expect(await assignmentsOf({ motorcycleId: stored.id })).toEqual([
      {
        motorcycleId: stored.id,
        driverId: rider.id,
        startsOn: toBusinessDay("2026-01-05"),
        endsOn: null,
      },
    ]);
    expect((await ridersOn(today)).get(stored.id)?.driverName).toBe("Lise Meitner");
    // Both writes are on the trail, as they would be one form at a time.
    const audited = await db.auditEvent.findMany({
      where: { entityType: { in: ["Motorcycle", "Assignment"] }, action: "CREATE" },
    });
    expect(audited.map((event) => event.entityType).sort()).toEqual(["Assignment", "Motorcycle"]);
  });

  it("starts the rider on the purchase day when the motorcycle is not yet in service", async () => {
    const rider = await createDriver();

    await upsertMotorcycle(
      motorcycle({
        number: 8,
        enteredServiceOn: null,
        acquiredOn: toBusinessDay("2026-03-01"),
        riderId: rider.id,
      }),
      manager,
      TODAY,
    );

    const stored = await db.motorcycle.findUniqueOrThrow({
      where: { fleetId_number: { fleetId: LEGACY_FLEET_ID, number: 8 } },
    });
    expect(await assignmentsOf({ motorcycleId: stored.id })).toEqual([
      {
        motorcycleId: stored.id,
        driverId: rider.id,
        startsOn: toBusinessDay("2026-03-01"),
        endsOn: null,
      },
    ]);
  });

  it("records neither the motorcycle nor the assignment when the rider has left", async () => {
    const gone = await createDriver("Gone");
    await db.driver.update({ where: { id: gone.id }, data: { status: "LEFT" } });

    await expect(
      upsertMotorcycle(motorcycle({ number: 9, riderId: gone.id }), manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "driver.cannotAssignLeft" });

    expect(await db.motorcycle.count({ where: { number: 9 } })).toBe(0);
    expect(await db.assignment.count()).toBe(0);
  });

  it("takes no rider on a correction: who rides is changed through a handover", async () => {
    const existing = await createMotorcycle({ number: 3 });
    const rider = await createDriver();

    await expect(
      upsertMotorcycle(
        motorcycle({ id: existing.id, number: 3, riderId: rider.id, reason: "corrected" }),
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "errors.INVALID_INPUT" });
    expect(await db.assignment.count()).toBe(0);
  });

  it("names the field of a date the fleet has not reached", async () => {
    const today = TODAY;
    await expect(
      upsertMotorcycle(motorcycle({ enteredServiceOn: addDays(today, 1) }), manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { day: today, field: "enteredServiceOn" },
    });
  });
});

describe("a driver added with their motorcycle", () => {
  it("puts them on it from the day they join, in one write", async () => {
    const bike = await createMotorcycle({ number: 4 });

    await upsertDriver(driver({ motorcycleId: bike.id }), manager, TODAY);

    const stored = await db.driver.findFirstOrThrow({ where: { name: "Emmy Noether" } });
    expect(await assignmentsOf({ driverId: stored.id })).toEqual([
      {
        motorcycleId: bike.id,
        driverId: stored.id,
        startsOn: toBusinessDay("2026-02-01"),
        endsOn: null,
      },
    ]);
  });

  it("refuses a motorcycle somebody else rides over those days, and records no driver", async () => {
    const bike = await createMotorcycle({ number: 5 });
    const current = await createDriver("Current rider");
    await putRide(
      { motorcycleId: bike.id, driverId: current.id, startsOn: toBusinessDay("2026-01-10") },
      manager,
      TODAY,
    );

    await expect(
      upsertDriver(driver({ motorcycleId: bike.id }), manager, TODAY),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      messageKey: "driver.overlapError",
    });

    expect(await db.driver.count({ where: { name: "Emmy Noether" } })).toBe(0);
    expect(await assignmentsOf({ motorcycleId: bike.id })).toHaveLength(1);
  });

  it("refuses a motorcycle that had left the fleet before they joined", async () => {
    const bike = await createMotorcycle({ number: 6 });
    await db.motorcycle.update({
      where: { id: bike.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-01-20T00:00:00Z") },
    });

    await expect(
      upsertDriver(driver({ motorcycleId: bike.id }), manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "validation.assignmentAfterExit",
    });
    expect(await db.driver.count()).toBe(0);
  });

  it("ends the assignment on the day a motorcycle that has since left did", async () => {
    const bike = await createMotorcycle({ number: 6 });
    await db.motorcycle.update({
      where: { id: bike.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-03-01T00:00:00Z") },
    });

    await upsertDriver(driver({ motorcycleId: bike.id }), manager, TODAY);

    const stored = await db.driver.findFirstOrThrow({ where: { name: "Emmy Noether" } });
    expect(await assignmentsOf({ driverId: stored.id })).toEqual([
      {
        motorcycleId: bike.id,
        driverId: stored.id,
        startsOn: toBusinessDay("2026-02-01"),
        endsOn: toBusinessDay("2026-03-01"),
      },
    ]);
  });

  it("takes no motorcycle on a correction", async () => {
    const bike = await createMotorcycle({ number: 2 });
    const existing = await createDriver("Existing");

    await expect(
      upsertDriver(
        driver({
          id: existing.id,
          name: "Existing",
          joinedOn: toBusinessDay("2026-01-01"),
          motorcycleId: bike.id,
          reason: "corrected",
        }),
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "errors.INVALID_INPUT" });
    expect(await db.assignment.count()).toBe(0);
  });

  it("names the field of a joining day the fleet has not reached", async () => {
    const today = TODAY;
    await expect(
      upsertDriver(driver({ joinedOn: addDays(today, 1) }), manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { day: today, field: "joinedOn" },
    });
  });
});
