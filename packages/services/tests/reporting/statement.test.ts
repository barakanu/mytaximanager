import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay, type BusinessDay } from "@mtm/domain";
import { recordContribution } from "../../src/documents/contributions";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment } from "../../src/documents/repayments";
import { recordExpense } from "../../src/documents/expenses";
import { accountBalances } from "../../src/ledger/balances";
import { recordPayout } from "../../src/documents/payouts";
import { monthStatement } from "../../src/reporting/statement";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createRider,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * The month on one page.
 *
 * The reports are read on a fixed today, after the months they cover; the
 * month under way is read up to its own today, and compared with the same
 * days before it.
 */

/** The fleet's today for these reports. */
const TODAY = toBusinessDay("2026-09-25");

let managerId: string;
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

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

describe("the month's statement", () => {
  it("reads takings, costs, cash, capital and debts as they stood at the end of the month", async () => {
    const motorcycle = await createMotorcycle({ number: 1, purchasePrice: 500_000 });
    await createRider(motorcycle.id, "Alhazen");
    const partner = await createPartner();
    const driver = await createDriver("Bhaskara");

    // Monday 3 to Wednesday 5 August, one day short.
    await takings(manager, motorcycle.id, "2026-08-03", 6_000);
    await takings(manager, motorcycle.id, "2026-08-04", 3_000, "RAIN");
    await takings(manager, motorcycle.id, "2026-08-05", 6_000);
    await expense(toBusinessDay("2026-08-04"), 2_500, "FUEL");
    await expense(toBusinessDay("2026-08-06"), 500_000, "ACQUISITION");
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-08-03"),
        partnerId: partner.id,
        amount: 300_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    await recordPayout(
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: toBusinessDay("2026-08-20"),
        amount: 50_000,
        account: "CASH",
        reference: null,
        note: null,
      },
      manager,
    );
    const { debt } = await createDebt(
      {
        type: "SUPPLIER",
        counterparty: "Garage Torricelli",
        driverId: null,
        initialAmount: 100_000,
        contractedOn: toBusinessDay("2026-08-05"),
        dueOn: null,
        description: null,
        clientMutationId: mutationId(),
      },
      manager,
    );
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: toBusinessDay("2026-08-10"),
        amount: 40_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    // Repaid the month after: still owed at the end of August.
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: toBusinessDay("2026-09-01"),
        amount: 30_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: null,
        driverId: driver.id,
        initialAmount: 20_000,
        contractedOn: toBusinessDay("2026-08-12"),
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    const statement = await monthStatement(toBusinessDay("2026-08-14"), TODAY);

    expect(statement.month).toBe("2026-08-01");
    expect(statement.from).toBe("2026-08-01");
    expect(statement.to).toBe("2026-08-31");
    expect(statement.takings).toMatchObject({
      actual: 15_000,
      daysWorked: 3,
      // Twenty-one working days in August 2026.
      operableDays: 21,
      adjustedTarget: 21 * 6_000,
    });
    // The statement lists the days still to record, each with what it lacks.
    expect(statement.daysToRecord).toHaveLength(18);
    expect(statement.daysToRecord.every((entry) => entry.missing === 1)).toBe(true);
    expect(statement.daysToRecord[0]?.day).toBe("2026-08-06");
    expect(statement.perMotorcycle).toEqual([
      {
        motorcycle: { id: motorcycle.id, number: 1, make: "Test" },
        actual: 15_000,
        adjustedTarget: 21 * 6_000,
        adjustedRate: expect.any(Number),
        daysWorked: 3,
        operableDays: 21,
        unrecordedDays: 18,
      },
    ]);
    expect(statement.expenses).toEqual({
      total: 2_500,
      byCategory: [{ category: "FUEL", total: 2_500, count: 1 }],
      acquisitions: 500_000,
    });
    expect(statement.result).toBe(12_500);
    // Two full days fed the fund.
    expect(statement.maintenanceSetAside).toBe(2_000);
    expect(statement.capital).toEqual({
      contributions: 300_000,
      payouts: 50_000,
      fleetValue: 500_000,
    });
    expect(statement.debts).toEqual({ supplier: 60_000, advances: 20_000 });
    expect(statement.cash.opening.total).toBe(0);
    // Paying a supplier back is cash going out, like the advance to the driver.
    expect(statement.cash.closing.total).toBe(
      300_000 + 15_000 - 2_500 - 500_000 - 50_000 - 40_000 - 20_000,
    );
    // The September repayment has left the cash since, and not August's.
    expect((await accountBalances()).total).toBe(statement.cash.closing.total - 30_000);
    expect(statement.previous).toBeNull();
  });

  it("reads the month under way up to today, against the same days of the month before", async () => {
    const today = toBusinessDay("2026-08-14");
    const motorcycle = await createMotorcycle({ number: 1 });
    await takings(manager, motorcycle.id, "2026-07-01", 6_000);
    // After the same day of the month before: not in what the month is set against.
    await takings(manager, motorcycle.id, "2026-07-20", 6_000);
    await takings(manager, motorcycle.id, today, 6_000);

    const statement = await monthStatement(today, today);

    expect(statement.from).toBe("2026-08-01");
    expect(statement.to).toBe(today);
    expect(statement.takings.actual).toBe(6_000);
    expect(statement.previous).toEqual({ actual: 6_000, expenses: 0, result: 6_000 });
  });

  it("sets a finished short month against the whole of the month before", async () => {
    // June has thirty days and May thirty-one: May 31 is part of the month June
    // is compared with, not a day dropped because June has no 31st.
    const motorcycle = await createMotorcycle({ number: 1 });
    await takings(manager, motorcycle.id, "2026-05-01", 6_000);
    await takings(manager, motorcycle.id, "2026-05-31", 6_000);
    await takings(manager, motorcycle.id, "2026-06-30", 6_000);

    const statement = await monthStatement(toBusinessDay("2026-06-15"), TODAY);

    expect(statement.to).toBe("2026-06-30");
    expect(statement.previous).toEqual({ actual: 12_000, expenses: 0, result: 12_000 });
  });

  it("does not count a motorcycle gone at the end of the month as fleet", async () => {
    await createMotorcycle({ number: 1, purchasePrice: 400_000 });
    await db.motorcycle.updateMany({
      data: { leftServiceOn: new Date("2026-08-31T00:00:00.000Z") },
    });

    const statement = await monthStatement(toBusinessDay("2026-08-01"), TODAY);
    expect(statement.capital.fleetValue).toBe(0);
  });

  it("values the fleet by the dates, not by the status", async () => {
    // Bought after the month, so not part of its value.
    await createMotorcycle({
      number: 1,
      purchasePrice: 400_000,
      enteredServiceOn: toBusinessDay("2026-09-01"),
    });
    await db.motorcycle.updateMany({ data: { acquiredOn: new Date("2026-09-01T00:00:00.000Z") } });

    const statement = await monthStatement(toBusinessDay("2026-08-01"), TODAY);
    expect(statement.capital.fleetValue).toBe(0);
    expect(statement.perMotorcycle).toEqual([]);
  });
});
