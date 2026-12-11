import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { voidExpense } from "../../src/documents/expenses";
import { accountBalances } from "../../src/ledger/balances";
import { periodFigures } from "../../src/reporting/dashboard";
import {
  correctRevenue,
  recordRevenueWithTakingsCost,
  voidRevenue,
} from "../../src/documents/revenues";
import type { Actor } from "../../src/shared/actor";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";

/**
 * A cost the driver paid before handing the rest over.
 *
 * The takings are what the day earned. The expense takes the cost back out
 * of the account its category uses, so the drawer holds the notes and the
 * result is the takings less the cost. Voiding the day voids the cost.
 * Voiding the cost alone is refused.
 */

const DAY = toBusinessDay("2026-09-07");
const TARGET = OPERATION.defaultDailyTarget;
const FUEL = 2_000;
const NOTES = TARGET - FUEL;

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function ridden() {
  const motorcycle = await createMotorcycle();
  const driver = await createDriver();
  await db.assignment.create({
    data: {
      motorcycleId: motorcycle.id,
      driverId: driver.id,
      startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
    },
  });
  return { motorcycle, driver };
}

function day(
  motorcycleId: string,
  cost: { category: "FUEL" | "REPAIR"; amount: number; description: string } = {
    category: "FUEL",
    amount: FUEL,
    description: "Full tank",
  },
  amount = NOTES + cost.amount,
) {
  return {
    clientMutationId: mutationId(),
    motorcycleId,
    date: DAY,
    amount,
    type: "FULL_DAY" as const,
    reason: null,
    note: null,
    takingsCost: cost,
  };
}

describe("a cost paid from the day's takings", () => {
  it("counts the day in full and leaves the drawer the notes", async () => {
    const { motorcycle } = await ridden();
    const before = await accountBalances();
    const { revenue } = await recordRevenueWithTakingsCost(day(motorcycle.id), manager);

    expect(revenue).toMatchObject({ amount: TARGET, type: "FULL_DAY" });
    expect(revenue.takingsCost).toMatchObject({
      amount: FUEL,
      category: "FUEL",
      account: "CASH",
      description: "Full tank",
      voidedAt: null,
    });
    const after = await accountBalances();
    expect(after.cash - before.cash).toBe(NOTES - OPERATION.defaultMaintenanceShare);
    expect(after.maintenanceFund - before.maintenanceFund).toBe(OPERATION.defaultMaintenanceShare);
    expect(after.total - before.total).toBe(NOTES);

    const figures = await periodFigures(DAY, DAY);
    expect(figures).toMatchObject({ revenue: TARGET, expenses: FUEL, result: NOTES });
  });

  it("is one write: a replay records nothing a second time, and a different cost is refused", async () => {
    const { motorcycle } = await ridden();
    const input = day(motorcycle.id);
    const first = await recordRevenueWithTakingsCost(input, manager);
    const again = await recordRevenueWithTakingsCost(input, manager);
    expect(again.alreadyRecorded).toBe(true);
    expect(again.revenue.id).toBe(first.revenue.id);
    expect(await db.expense.count({ where: { settledWithRevenueId: { not: null } } })).toBe(1);

    await expect(
      recordRevenueWithTakingsCost(
        { ...input, takingsCost: { ...input.takingsCost, amount: 1_000 } },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });

  it("is voided with the day, and not on its own", async () => {
    const { motorcycle } = await ridden();
    const before = await accountBalances();
    const { revenue } = await recordRevenueWithTakingsCost(day(motorcycle.id), manager);
    const costId = revenue.takingsCost!.id;

    await expect(voidExpense(costId, "the pump was wrong", manager)).rejects.toMatchObject({
      messageKey: "takingsCost.voidWithTheDay",
    });
    expect(
      await db.expense.findUnique({ where: { id: costId }, select: { voidedAt: true } }),
    ).toMatchObject({
      voidedAt: null,
    });

    await voidRevenue(revenue.id, "the day was wrong", manager);
    const cost = await db.expense.findUniqueOrThrow({ where: { id: costId } });
    expect(cost.voidedAt).not.toBeNull();
    expect((await accountBalances()).total).toBe(before.total);

    const expenseVoid = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Expense", entityId: costId, action: "VOID" },
    });
    await expect(revertChange(expenseVoid.id, "put the cost back", manager)).rejects.toMatchObject({
      messageKey: "takingsCost.revertWithTheDay",
    });
  });

  it("follows a plain correction, and a correction can replace it or remove it", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenueWithTakingsCost(day(motorcycle.id), manager);

    const carried = await correctRevenue(
      revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET,
        type: "FULL_DAY",
        reason: null,
        note: "counted again",
      },
      "the note was missing",
      manager,
    );
    expect(carried.revenue.takingsCost).toMatchObject({
      amount: FUEL,
      category: "FUEL",
      voidedAt: null,
    });
    expect(carried.revenue.id).not.toBe(revenue.id);
    expect(
      await db.expense.findUnique({
        where: { settledWithRevenueId: revenue.id },
        select: { voidedAt: true },
      }),
    ).toMatchObject({ voidedAt: expect.any(Date) });

    const replaced = await correctRevenue(
      carried.revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      "it was a repair, not fuel",
      manager,
      { category: "REPAIR", amount: 1_500, description: "Inner tube" },
    );
    expect(replaced.revenue.takingsCost).toMatchObject({
      category: "REPAIR",
      amount: 1_500,
      account: "MAINTENANCE_FUND",
    });
    const afterRepair = await accountBalances();
    expect(afterRepair.total).toBe(TARGET - 1_500);

    const dropped = await correctRevenue(
      replaced.revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: NOTES,
        type: "PARTIAL",
        reason: "OTHER",
        note: "the cost was the driver's",
      },
      "there was no cost of the fleet",
      manager,
      "drop",
    );
    expect(dropped.revenue.takingsCost).toBeNull();
    expect((await accountBalances()).total).toBe(NOTES);
    expect(
      await db.expense.count({ where: { voidedAt: null, settledWithRevenueId: { not: null } } }),
    ).toBe(0);
  });

  it("comes back with the takings a revert restores, not with the row just voided", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenueWithTakingsCost(day(motorcycle.id), manager);
    const changed = await correctRevenue(
      revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: TARGET + 1_000,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      "a thousand more",
      manager,
      { category: "FUEL", amount: 500, description: "Un litre" },
    );
    expect(changed.revenue.takingsCost?.amount).toBe(500);

    const correction = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Revenue", entityId: changed.revenue.id, action: "CORRECT" },
    });
    await revertChange(correction.id, "the first figure was right", manager);

    const live = await db.revenue.findFirstOrThrow({
      where: { motorcycleId: motorcycle.id, voidedAt: null },
      select: {
        amount: true,
        takingsCost: { select: { amount: true, category: true, voidedAt: true } },
      },
    });
    expect(live.amount).toBe(TARGET);
    expect(live.takingsCost).toMatchObject({ amount: FUEL, category: "FUEL", voidedAt: null });
    expect((await accountBalances()).total).toBe(NOTES);
  });
});
