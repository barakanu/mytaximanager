import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { dayStatus } from "../../src/documents/day-status";
import { fleetCounts, listMotorcycles } from "../../src/fleet/motorcycles";
import {
  createManager,
  createMotorcycle,
  createRider,
  db,
  resetDatabase,
} from "../support/helpers";

/**
 * What each motorcycle owes on the day's screen: the one rule
 * (`expectationOf`), read once for the day, and the terms in force that day.
 */

const day = toBusinessDay;
const THURSDAY = day("2026-09-10");
const SATURDAY = day("2026-09-12");

beforeEach(async () => {
  await resetDatabase();
  await createManager();
});

/** Four motorcycles: ridden, ridden by nobody, at the garage, and ridden at a raised target. */
async function fleet() {
  const due = await createMotorcycle({ number: 1 });
  await createRider(due.id, "Alhazen");
  await createMotorcycle({ number: 2 });
  const atTheGarage = await createMotorcycle({ number: 3 });
  await createRider(atTheGarage.id, "Bhaskara");
  await db.motorcycleStandDown.create({
    data: { motorcycleId: atTheGarage.id, startsOn: businessDayToDate(THURSDAY), reason: "PAPERS" },
  });
  const raised = await createMotorcycle({ number: 4 });
  await createRider(raised.id, "Dirac");
  await db.motorcycleTerms.create({
    data: {
      motorcycleId: raised.id,
      startsOn: businessDayToDate(THURSDAY),
      dailyTarget: 7_000,
      maintenanceShare: 1_500,
    },
  });
}

describe("the day's screen", () => {
  it("says what each motorcycle owes that day, at that day's terms", async () => {
    await fleet();
    const rows = await dayStatus(THURSDAY);
    expect(rows.map((row) => [row.motorcycle.number, row.expectation])).toEqual([
      [1, { kind: "DUE", target: 6_000, maintenanceShare: 1_000, driverId: expect.any(String) }],
      [2, { kind: "NO_DRIVER", target: 6_000 }],
      [
        3,
        {
          kind: "STOOD_DOWN",
          reason: "PAPERS",
          // The stored period, which the day's screen ends when it rode.
          standDownId: expect.any(String),
          since: THURSDAY,
          until: null,
          dayKind: "DUE",
          target: 6_000,
        },
      ],
      [4, { kind: "DUE", target: 7_000, maintenanceShare: 1_500, driverId: expect.any(String) }],
    ]);
    expect(rows[3]?.motorcycle).toMatchObject({ dailyTarget: 7_000, maintenanceShare: 1_500 });
    expect(rows[2]?.driver).toMatchObject({ name: "Bhaskara" });
    expect(rows[1]?.driver).toBeNull();
  });

  it("says a Saturday is the driver's, and a motorcycle at the garage is still at the garage", async () => {
    await fleet();
    const kinds = (await dayStatus(SATURDAY)).map((row) => row.expectation.kind);
    expect(kinds).toEqual(["DRIVER", "DRIVER", "STOOD_DOWN", "DRIVER"]);
  });
});

describe("the fleet's counts", () => {
  it("tells the motorcycles on the road from those at the garage", async () => {
    await fleet();
    await expect(fleetCounts(THURSDAY)).resolves.toEqual({
      total: 4,
      inService: 3,
      standingDown: 1,
    });
    await expect(fleetCounts(day("2026-09-09"))).resolves.toEqual({
      total: 4,
      inService: 4,
      standingDown: 0,
    });
    const listed = await listMotorcycles({ limit: 10 }, THURSDAY);
    expect(listed.map((one) => [one.number, one.standDown?.reason ?? null])).toEqual([
      [1, null],
      [2, null],
      [3, "PAPERS"],
      [4, null],
    ]);
  });
});
