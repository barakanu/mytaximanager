import { beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { systemReasonOf } from "../../src/audit/events";
import { addDays, businessDayToDate, toBusinessDay as day } from "@mtm/domain";

import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { getDriver, listDrivers, upsertDriver } from "../../src/fleet/drivers";
import { getMotorcycle, listMotorcycles, upsertMotorcycle } from "../../src/fleet/motorcycles";
import {
  recordMotorcycleSale,
  salesOfMotorcycle,
  voidMotorcycleSale,
} from "../../src/documents/sales";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * A motorcycle's own page and a driver's own page: one record, read by id,
 * with everything the page shows — the riders and the sale of a motorcycle,
 * the motorcycles of a driver — and the id a form that adds one is answered
 * with, so it can open that page.
 */

let manager: Actor;
/** The fleet's day in every test here: the suite's (`support/clock.ts`). */
const today = TODAY;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const motorcycleInput = (overrides: Partial<Parameters<typeof upsertMotorcycle>[0]> = {}) => ({
  number: 1,
  make: "Test",
  model: null,
  plate: null,
  status: "ACTIVE" as const,
  acquiredOn: day("2026-01-01"),
  enteredServiceOn: day("2026-01-05"),
  leftServiceOn: null,
  purchasePrice: 500_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  notes: null,
  ...overrides,
});

const driverInput = (overrides: Partial<Parameters<typeof upsertDriver>[0]> = {}) => ({
  name: "Emmy Noether",
  phone: null,
  hasLicence: true,
  status: "ACTIVE" as const,
  joinedOn: day("2026-02-01"),
  leftOn: null,
  notes: null,
  ...overrides,
});

describe("a motorcycle read for its own page", () => {
  it("carries its facts, its riders most recent first, and its sales live first", async () => {
    const motorcycle = await createMotorcycle({ number: 3, purchasePrice: 450_000 });
    const first = await createDriver("Lise Meitner");
    const next = await createDriver("Emmy Noether");
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: day("2026-02-01"),
        endsOn: day("2026-03-01"),
      },
      manager,
      TODAY,
    );
    await putRide(
      { motorcycleId: motorcycle.id, driverId: next.id, startsOn: day("2026-03-02") },
      manager,
      TODAY,
    );
    // Sold, one sale recorded in error and voided, then the right one.
    const leftOn = addDays(today, -10);
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(leftOn) },
    });
    const sale = (motorcycleId: string, amount: number) => ({
      clientMutationId: mutationId(),
      motorcycleId,
      date: addDays(today, -5),
      amount,
      account: "CASH" as const,
      note: null,
    });
    const wrong = await recordMotorcycleSale(sale(motorcycle.id, 200_000), manager);
    await voidMotorcycleSale(wrong.sale.id, "typed the wrong price", manager);
    const right = await recordMotorcycleSale(sale(motorcycle.id, 320_000), manager);

    const record = await getMotorcycle(motorcycle.id, TODAY);

    expect(record).toMatchObject({
      id: motorcycle.id,
      number: 3,
      purchasePrice: 450_000,
      status: "SOLD",
      leftServiceOn: leftOn,
      attachments: [],
    });
    expect(record.assignments.map((item) => [item.driverName, item.startsOn, item.endsOn])).toEqual(
      [
        ["Emmy Noether", "2026-03-02", null],
        ["Lise Meitner", "2026-02-01", "2026-03-01"],
      ],
    );
    expect(record.assignments.map((item) => item.driverId)).toEqual([next.id, first.id]);
    expect(record.sales.map((item) => [item.id, item.amount, item.voidedAt === null])).toEqual([
      [right.sale.id, 320_000, true],
      [wrong.sale.id, 200_000, false],
    ]);
    // The same list the page reads on its own, and nothing of another motorcycle's.
    const other = await createMotorcycle({ number: 4 });
    expect(await salesOfMotorcycle(other.id)).toEqual([]);
  });

  it("names an anonymised rider with an empty name rather than dropping the ride", async () => {
    const motorcycle = await createMotorcycle({ number: 5 });
    const gone = await createDriver("Rosalind Franklin");
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: gone.id,
        startsOn: day("2026-02-01"),
        endsOn: day("2026-02-20"),
      },
      manager,
      TODAY,
    );
    await db.driver.update({
      where: { id: gone.id },
      data: { status: "LEFT", leftOn: businessDayToDate(day("2026-02-20")) },
    });
    await anonymizeDriver(gone.id, manager, new Date());

    const record = await getMotorcycle(motorcycle.id, TODAY);
    expect(record.assignments).toHaveLength(1);
    expect(record.assignments[0]?.driverName).toBe("");
  });

  it("explains the assignment an anonymisation closes", async () => {
    const motorcycle = await createMotorcycle({ number: 5 });
    const gone = await createDriver("Rosalind Franklin");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: gone.id, startsOn: day("2026-02-01") },
      manager,
      TODAY,
    );
    // Marked as gone by a record written before leaving closed assignments.
    await db.driver.update({
      where: { id: gone.id },
      data: { status: "LEFT", leftOn: businessDayToDate(day("2026-02-20")) },
    });
    await anonymizeDriver(gone.id, manager, new Date());

    const assignment = await db.assignment.findFirstOrThrow({ where: { driverId: gone.id } });
    expect(assignment.endsOn).toEqual(businessDayToDate(day("2026-02-20")));
    const update = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Assignment", entityId: assignment.id, action: "UPDATE" },
    });
    expect(systemReasonOf(update.reason)).toBe("driverAnonymized");
  });

  it("is not found under an id that names nothing", async () => {
    await expect(
      getMotorcycle("00000000-0000-7000-8000-000000000000", TODAY),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      messageKey: "errors.NOT_FOUND",
      params: { what: "motorcycle.one" },
    });
  });
});

describe("a driver read for their own page", () => {
  it("carries every motorcycle they rode, most recent first, and the one they ride now", async () => {
    const driver = await createDriver("Chien-Shiung Wu");
    const one = await createMotorcycle({ number: 1 });
    const two = await createMotorcycle({ number: 2 });
    await putRide(
      {
        motorcycleId: one.id,
        driverId: driver.id,
        startsOn: day("2026-02-01"),
        endsOn: day("2026-02-28"),
      },
      manager,
      TODAY,
    );
    await putRide(
      { motorcycleId: two.id, driverId: driver.id, startsOn: day("2026-03-01") },
      manager,
      TODAY,
    );

    const record = await getDriver(driver.id, TODAY);

    expect(record).toMatchObject({
      id: driver.id,
      name: "Chien-Shiung Wu",
      status: "ACTIVE",
      assignmentCount: 2,
      currentAssignment: { motorcycleNumber: 2, since: day("2026-03-01") },
    });
    expect(
      record.assignments.map((item) => [item.motorcycleId, item.motorcycleNumber, item.endsOn]),
    ).toEqual([
      [two.id, 2, null],
      [one.id, 1, "2026-02-28"],
    ]);
  });

  it("has no current motorcycle once every ride has ended", async () => {
    const driver = await createDriver();
    const one = await createMotorcycle({ number: 1 });
    await putRide(
      {
        motorcycleId: one.id,
        driverId: driver.id,
        startsOn: day("2026-02-01"),
        endsOn: day("2026-02-28"),
      },
      manager,
      TODAY,
    );
    expect((await getDriver(driver.id, TODAY)).currentAssignment).toBeNull();
  });

  it("is not found under an id that names nothing", async () => {
    await expect(getDriver("00000000-0000-7000-8000-000000000000", TODAY)).rejects.toMatchObject({
      code: "NOT_FOUND",
      messageKey: "errors.NOT_FOUND",
      params: { what: "driver.one" },
    });
  });
});

describe("the id a form is answered with", () => {
  it("is the new motorcycle's, and the corrected motorcycle's own", async () => {
    const { id } = await upsertMotorcycle(motorcycleInput({ number: 7 }), manager, TODAY);
    const stored = await db.motorcycle.findUniqueOrThrow({
      where: { fleetId_number: { fleetId: LEGACY_FLEET_ID, number: 7 } },
    });
    expect(id).toBe(stored.id);

    const corrected = await upsertMotorcycle(
      {
        ...motorcycleInput({ number: 7, plate: "AB-123-CD" }),
        id,
        reason: "plate read off the paper",
      },
      manager,
      TODAY,
    );
    expect(corrected.id).toBe(id);
    expect((await getMotorcycle(id, TODAY)).plate).toBe("AB-123-CD");
  });

  it("is the new driver's, and the corrected driver's own", async () => {
    const { id } = await upsertDriver(driverInput(), manager, TODAY);
    const stored = await db.driver.findFirstOrThrow({ where: { name: "Emmy Noether" } });
    expect(id).toBe(stored.id);

    const corrected = await upsertDriver(
      { ...driverInput({ hasLicence: false }), id, reason: "licence not yet issued" },
      manager,
      TODAY,
    );
    expect(corrected.id).toBe(id);
    expect((await getDriver(id, TODAY)).hasLicence).toBe(true);
  });
});

describe("the fleet and the roster, a page at a time", () => {
  it("reads the motorcycles by number and the drivers by name, from where a page stopped", async () => {
    for (const number of [3, 1, 2]) await createMotorcycle({ number });
    for (const name of ["Curie", "Bohr", "Abel"]) await createDriver(name);

    const firstBikes = await listMotorcycles({ limit: 2 }, TODAY);
    expect(firstBikes.map((motorcycle) => motorcycle.number)).toEqual([1, 2]);
    const nextBikes = await listMotorcycles({ limit: 2, cursor: firstBikes[1]!.id }, TODAY);
    expect(nextBikes.map((motorcycle) => motorcycle.number)).toEqual([3]);

    const firstDrivers = await listDrivers({ limit: 2 }, TODAY);
    expect(firstDrivers.map((driver) => driver.name)).toEqual(["Abel", "Bohr"]);
    const through = await listDrivers({ limit: 5, through: firstDrivers[1]!.id }, TODAY);
    expect(through.map((driver) => driver.name)).toEqual(["Abel", "Bohr"]);
  });
});
