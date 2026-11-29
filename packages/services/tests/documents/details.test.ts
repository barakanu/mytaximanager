import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { createDebt, updateDebtDetails, voidDebt } from "../../src/documents/debts";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import type { Actor } from "../../src/shared/actor";
import { createManager, db, mutationId, resetDatabase, trailOf } from "../support/helpers";

/**
 * The wording of a record — an expense's supplier and description, a debt's
 * due date and description — is completed in place, with a reason. Once the
 * record is voided it is closed to that too, whether the change comes from a
 * form or from a revert.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function expense() {
  const { expense: row } = await recordExpense(
    {
      clientMutationId: mutationId(),
      date: DAY,
      category: "FUEL",
      amount: 4_000,
      account: "CASH",
      description: "Fuel",
    },
    manager,
  );
  return row;
}

async function debt() {
  const { debt: row } = await createDebt(
    {
      clientMutationId: mutationId(),
      type: "SUPPLIER",
      counterparty: "Garage",
      initialAmount: 50_000,
      contractedOn: DAY,
    },
    manager,
  );
  return row;
}

describe("an expense's wording", () => {
  it("is refused once the expense is voided, and stays as it was", async () => {
    const row = await expense();
    await voidExpense(row.id, "entered twice", manager);

    await expect(
      updateExpenseDetails(
        { id: row.id, supplier: "Station", description: "Fuel, full", reason: "receipt" },
        manager,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "correction.alreadyVoided" });
    expect(await db.expense.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      supplier: null,
      description: "Fuel",
    });
  });

  it("is not written back by a revert once the expense is voided", async () => {
    const row = await expense();
    await updateExpenseDetails(
      { id: row.id, supplier: "Station", description: "Fuel, full", reason: "receipt" },
      manager,
    );
    const [update] = await trailOf("Expense", row.lineageId);
    await voidExpense(row.id, "entered twice", manager);

    await expect(revertChange(update!.id, "wrong receipt", manager)).rejects.toMatchObject({
      messageKey: "correction.alreadyVoided",
    });
  });
});

describe("a debt's due date and description", () => {
  it("are refused once the debt is voided, and stay as they were", async () => {
    const row = await debt();
    await voidDebt(row.id, "opened twice", manager);

    await expect(
      updateDebtDetails(
        { id: row.id, dueOn: addDays(DAY, 30), description: "brakes", reason: "invoice" },
        manager,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "correction.alreadyVoided" });
    expect(await db.debt.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      dueOn: null,
      description: null,
    });
  });

  it("keep a blank description as none", async () => {
    const row = await debt();
    const updated = await updateDebtDetails(
      { id: row.id, dueOn: null, description: "", reason: "cleared" },
      manager,
    );
    expect(updated.description).toBeNull();
  });
});
