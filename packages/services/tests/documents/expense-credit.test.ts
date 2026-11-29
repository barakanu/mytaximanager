import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { accountBalances } from "../../src/ledger/balances";
import { createDebt, updateDebtDetails, voidDebt } from "../../src/documents/debts";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { correctExpense, recordExpense, voidExpense } from "../../src/documents/expenses";
import { getDebt } from "../../src/documents/debt-balances";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { revertChange } from "../../src/audit/revert";
import { operatingExpenses } from "../../src/reporting/week";
import type { Actor } from "../../src/shared/actor";
import { createManager, db, mutationId, resetDatabase, trailOf } from "../support/helpers";

/**
 * A cost on credit is the expense and a supplier debt, and posts nothing
 * until the debt is repaid.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

function credit(amount = 15_000) {
  return {
    clientMutationId: mutationId(),
    date: DAY,
    category: "REPAIR" as const,
    amount,
    onCredit: true as const,
    description: "Clutch",
    supplier: "Garage",
    dueOn: toBusinessDay("2026-09-21"),
  };
}

describe("a cost on credit", () => {
  it("counts as an operating cost and opens a supplier debt, without touching cash", async () => {
    const before = await accountBalances();
    const { expense } = await recordExpense(credit(), manager);
    expect(expense.account).toBeNull();
    expect(expense.debt?.id).toBeTruthy();
    expect(await accountBalances()).toEqual(before);
    expect((await operatingExpenses(DAY, DAY)).total).toBe(15_000);
    expect(await db.ledgerEntry.count({ where: { expenseId: expense.id } })).toBe(0);

    const debt = await getDebt(expense.debt!.id);
    expect(debt).toMatchObject({
      type: "SUPPLIER",
      counterparty: "Garage",
      initialAmount: 15_000,
      outstanding: 15_000,
      description: "Clutch",
    });
    expect(debt.expense?.id).toBe(expense.id);
  });

  it("moves cash only when the supplier is paid", async () => {
    const { cash } = await accountBalances();
    const { expense } = await recordExpense(credit(), manager);
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: expense.debt!.id,
        date: DAY,
        amount: 15_000,
        account: "CASH",
      },
      manager,
    );
    expect((await accountBalances()).cash).toBe(cash - 15_000);
    expect((await getDebt(expense.debt!.id)).outstanding).toBe(0);
  });

  it("is one write: a replay records nothing a second time", async () => {
    const input = credit();
    const first = await recordExpense(input, manager);
    const replay = await recordExpense(input, manager);
    expect(replay.alreadyRecorded).toBe(true);
    expect(replay.expense.id).toBe(first.expense.id);
    expect(await db.expense.count()).toBe(1);
    expect(await db.debt.count({ where: { type: "SUPPLIER" } })).toBe(1);
  });

  it("voids its supplier debt with it, and refuses while a repayment still stands", async () => {
    const { expense } = await recordExpense(credit(), manager);
    const debtId = expense.debt!.id;
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId,
        date: DAY,
        amount: 5_000,
        account: "CASH",
      },
      manager,
    );
    await expect(voidExpense(expense.id, "entered twice", manager)).rejects.toMatchObject({
      messageKey: "debt.hasLiveRepayments",
    });
    expect((await db.expense.findUniqueOrThrow({ where: { id: expense.id } })).voidedAt).toBeNull();

    const live = await db.repayment.findFirstOrThrow({ where: { debtId, voidedAt: null } });
    await voidRepayment(live.id, "entered twice", manager);
    await voidExpense(expense.id, "entered twice", manager);
    expect(
      (await db.expense.findUniqueOrThrow({ where: { id: expense.id } })).voidedAt,
    ).not.toBeNull();
    expect((await db.debt.findUniqueOrThrow({ where: { id: debtId } })).voidedAt).not.toBeNull();
  });

  it("is put right from the expense, not from the debt", async () => {
    const { expense } = await recordExpense(credit(), manager);
    await expect(voidDebt(expense.debt!.id, "entered twice", manager)).rejects.toMatchObject({
      messageKey: "expense.voidFromExpense",
    });

    const { expense: successor } = await correctExpense(
      expense.id,
      { ...credit(18_000), description: "Clutch and cable" },
      "misread the bill",
      manager,
    );
    expect(successor.amount).toBe(18_000);
    expect(successor.debt?.id).not.toBe(expense.debt!.id);
    expect(
      (await db.debt.findUniqueOrThrow({ where: { id: expense.debt!.id } })).voidedAt,
    ).not.toBeNull();
    expect((await getDebt(successor.debt!.id)).outstanding).toBe(18_000);
  });

  it("leaves a supplier debt that is not a cost untouched", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Dealer",
        initialAmount: 800_000,
        contractedOn: DAY,
      },
      manager,
    );
    expect(debt.expense).toBeNull();
    await voidDebt(debt.id, "opened twice", manager);
    expect((await db.debt.findUniqueOrThrow({ where: { id: debt.id } })).voidedAt).not.toBeNull();
  });

  it("keeps the supplier its debt is owed to when its wording is completed", async () => {
    const { expense } = await recordExpense(credit(), manager);
    for (const supplier of [null, "Another garage"]) {
      await expect(
        updateExpenseDetails(
          { id: expense.id, description: "Clutch", supplier, reason: "tidying" },
          manager,
        ),
      ).rejects.toMatchObject({
        messageKey: "expense.onCreditKeepsSupplier",
        params: { field: "supplier" },
      });
    }
    const reworded = await updateExpenseDetails(
      { id: expense.id, description: "Clutch plate", supplier: "Garage", reason: "the part" },
      manager,
    );
    expect(reworded).toMatchObject({ description: "Clutch plate", supplier: "Garage" });
    // The expense and the debt still name one party.
    expect(await getDebt(expense.debt!.id)).toMatchObject({ counterparty: "Garage" });
  });

  it("names another supplier by a correction, which opens the debt with it", async () => {
    const { expense } = await recordExpense(credit(), manager);
    const { expense: successor } = await correctExpense(
      expense.id,
      { ...credit(), supplier: "Another garage" },
      "billed by the other garage",
      manager,
    );
    expect(successor.supplier).toBe("Another garage");
    expect(await getDebt(successor.debt!.id)).toMatchObject({ counterparty: "Another garage" });
  });

  it("is not due before the day of the cost", async () => {
    await expect(
      recordExpense({ ...credit(), dueOn: addDays(DAY, -1) }, manager),
    ).rejects.toMatchObject({ messageKey: "debt.dueBeforeContracted" });
    expect(await db.expense.count()).toBe(0);

    const { expense } = await recordExpense({ ...credit(), dueOn: DAY }, manager);
    await expect(
      updateDebtDetails(
        { id: expense.debt!.id, dueOn: addDays(DAY, -1), reason: "paid early" },
        manager,
      ),
    ).rejects.toMatchObject({
      messageKey: "debt.dueBeforeContracted",
      params: { field: "dueOn" },
    });
    expect((await getDebt(expense.debt!.id)).dueOn).toEqual(expense.date);
  });

  it("does not come back as a debt alone from the debt's history", async () => {
    const { expense } = await recordExpense(credit(), manager);
    const debt = await getDebt(expense.debt!.id);
    await voidExpense(expense.id, "entered twice", manager);
    const voidEvent = (await trailOf("Debt", debt.lineageId)).find(
      (event) => event.action === "VOID",
    )!;
    expect(voidEvent.reason).toBe("entered twice");

    await expect(revertChange(voidEvent.id, "it was owed", manager)).rejects.toMatchObject({
      messageKey: "expense.voidFromExpense",
    });
    expect(await db.debt.count({ where: { voidedAt: null } })).toBe(0);
  });

  it("is restored from the history as a cost on credit again", async () => {
    const { expense } = await recordExpense(credit(), manager);
    await voidExpense(expense.id, "entered twice", manager);
    const voidEvent = (await trailOf("Expense", expense.lineageId)).find(
      (event) => event.action === "VOID",
    )!;
    await revertChange(voidEvent.id, "it was the bill", manager);

    const live = await db.expense.findFirstOrThrow({
      where: { lineageId: expense.lineageId, voidedAt: null },
    });
    expect(live.account).toBeNull();
    expect(live.debtId).toBeTruthy();
    expect(live.debtId).not.toBe(expense.debt?.id);
    expect((await getDebt(live.debtId!)).outstanding).toBe(15_000);
  });
});
