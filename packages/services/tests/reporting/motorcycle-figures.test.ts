import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import { recordExpense } from "../../src/documents/expenses";
import { declareStandDown } from "../../src/fleet/stand-downs";
import { motorcycleFigures } from "../../src/reporting/motorcycle-figures";
import { performanceReport } from "../../src/reporting/performance";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createManager,
  createMotorcycle,
  createRider,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";

/**
 * A motorcycle's own page reads its figures for a period: the performance
 * screen's, for it alone, with the driver's own days counted by the same rule
 * and what it cost set against what it brought in.
 */

const MONDAY = toBusinessDay("2026-09-07");
const SUNDAY = toBusinessDay("2026-09-13");
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

describe("a motorcycle's figures for a period", () => {
  it("counts its days by the one rule and leaves its direct margin", async () => {
    const motorcycle = await createMotorcycle({ number: 4 });
    await createRider(motorcycle.id);
    const other = await createMotorcycle({ number: 5 });
    await createRider(other.id, "Other rider");

    await takings(manager, motorcycle.id, "2026-09-07");
    await takings(manager, motorcycle.id, "2026-09-08", 4_000, "RAIN");
    // Off the road Wednesday and Thursday; Friday nobody typed anything.
    await declareStandDown(
      {
        motorcycleId: motorcycle.id,
        startsOn: toBusinessDay("2026-09-09"),
        endsOn: toBusinessDay("2026-09-10"),
        reason: "REPAIR",
        notes: null,
      },
      manager,
      TODAY,
    );
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-09"),
        category: "REPAIR",
        amount: 3_000,
        account: "CASH",
        motorcycleId: motorcycle.id,
        description: "Clutch",
        supplier: null,
      },
      manager,
    );
    // Another motorcycle's day is not this one's.
    await takings(manager, other.id, "2026-09-07");

    const figures = await motorcycleFigures(motorcycle.id, MONDAY, SUNDAY);
    const actual = OPERATION.defaultDailyTarget + 4_000;
    expect(figures.performance.actual).toBe(actual);
    expect(figures.performance.daysWorked).toBe(2);
    expect(figures.performance.plannedStandDownDays).toBe(2);
    expect(figures.performance.plannedStandDownsByReason).toEqual([
      expect.objectContaining({ reason: "REPAIR", days: 2 }),
    ]);
    expect(figures.performance.unrecordedDays).toBe(1);
    // The week's other days are the driver's own under the seeded week.
    expect(figures.driverDays).toBe(7 - OPERATION.workingDays.length);
    expect(figures.expenses).toBe(3_000);
    expect(figures.launchCosts).toBe(0);
    expect(figures.directMargin).toBe(actual - 3_000);

    // The performance screen's row for it says the same.
    const report = await performanceReport(MONDAY, SUNDAY);
    const row = report.perMotorcycle.find((entry) => entry.motorcycle.id === motorcycle.id);
    expect(row?.performance).toEqual(figures.performance);
  });
});
