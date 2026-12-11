import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { fleetValueOn, selectableMotorcycles } from "../../src/fleet/motorcycles";
import { createMotorcycle, db, resetDatabase } from "../support/helpers";

/**
 * Which motorcycles are the fleet's on a day, asked by the pickers and by the
 * figures, and decided by the dates alone (`isOwnedOn`) — never by the status.
 */

const TODAY = toBusinessDay("2026-09-10");

beforeEach(async () => {
  await resetDatabase();
});

async function leaves(motorcycleId: string, day: string, status: "SOLD" | "ACTIVE") {
  await db.motorcycle.update({
    where: { id: motorcycleId },
    data: { status, leftServiceOn: businessDayToDate(toBusinessDay(day)) },
  });
}

describe("the motorcycles a record can still name", () => {
  it("are the ones the fleet owns at the end of today, whatever their status says", async () => {
    const riding = await createMotorcycle({ number: 1 });
    // Bought and not yet on the road: its papers and first costs are recorded now.
    const waiting = await createMotorcycle({ number: 2 });
    await db.motorcycle.update({ where: { id: waiting.id }, data: { enteredServiceOn: null } });
    const gone = await createMotorcycle({ number: 3 });
    // Left without a sale: the status still says active, the dates say gone.
    await leaves(gone.id, "2026-08-31", "ACTIVE");
    const leavingToday = await createMotorcycle({ number: 4 });
    await leaves(leavingToday.id, TODAY, "SOLD");
    const leavingLater = await createMotorcycle({ number: 5 });
    await leaves(leavingLater.id, "2026-09-11", "SOLD");

    expect(await selectableMotorcycles(TODAY)).toEqual([
      { id: riding.id, number: 1 },
      { id: waiting.id, number: 2 },
      { id: leavingLater.id, number: 5 },
    ]);
  });
});

describe("the fleet's value on a day", () => {
  it("is the price of what it owns by the end of that day", async () => {
    await createMotorcycle({ number: 1, purchasePrice: 400_000 });
    const sold = await createMotorcycle({ number: 2, purchasePrice: 700_000 });
    await leaves(sold.id, TODAY, "SOLD");

    expect(await fleetValueOn(toBusinessDay("2026-09-09"))).toBe(1_100_000);
    expect(await fleetValueOn(TODAY)).toBe(400_000);
    // Nothing had been bought yet.
    expect(await fleetValueOn(toBusinessDay("2025-12-31"))).toBe(0);
  });
});
