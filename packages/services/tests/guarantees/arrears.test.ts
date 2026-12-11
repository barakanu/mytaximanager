import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { refusedBy } from "../support/catalogue";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";

/**
 * What the database refuses of a shortfall: it names the day it was short,
 * and collecting it brings cash in.
 */

const DAY = toBusinessDay("2026-09-07");

beforeEach(resetDatabase);

describe("a shortfall names its day", () => {
  it("refuses a shortfall no day's takings open", async () => {
    const manager = await createManager();
    const driver = await createDriver();
    const refusal = await refusedBy("arrears_name_their_day");
    await expect(
      db.debt.create({
        data: {
          type: "DRIVER_ARREARS",
          driverId: driver.id,
          initialAmount: 2_000,
          contractedOn: businessDayToDate(DAY),
          clientMutationId: mutationId(),
          createdById: manager.id,
        },
      }),
    ).rejects.toThrow(refusal);
  });

  it("refuses takings that name a debt which is not that gap", async () => {
    const manager = await createManager();
    const driver = await createDriver();
    const motorcycle = await createMotorcycle();
    const debt = await db.debt.create({
      data: {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 2_000,
        contractedOn: businessDayToDate(DAY),
        clientMutationId: mutationId(),
        createdById: manager.id,
      },
    });
    const refusal = await refusedBy("revenues_are_posted");
    await expect(
      db.$transaction(async (tx) => {
        const revenue = await tx.revenue.create({
          data: {
            date: businessDayToDate(DAY),
            motorcycleId: motorcycle.id,
            driverId: driver.id,
            amount: 4_000,
            type: "PARTIAL",
            reason: "RAIN",
            target: 6_000,
            cashShare: 4_000,
            maintenanceShare: 0,
            arrearsDebtId: debt.id,
            clientMutationId: mutationId(),
            createdById: manager.id,
          },
        });
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: 4_000,
            date: businessDayToDate(DAY),
            kind: "REVENUE",
            revenueId: revenue.id,
            createdById: manager.id,
          },
        });
      }),
    ).rejects.toThrow(refusal);
  });
});
