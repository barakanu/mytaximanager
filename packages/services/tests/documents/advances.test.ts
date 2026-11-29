import { beforeEach, describe, expect, it } from "vitest";
import { getDebtAccount, outstandingTotals } from "../../src/documents/debt-balances";
import { createDebt, updateDebtDetails, voidDebt } from "../../src/documents/debts";
import { voidRepayment, recordRepayment } from "../../src/documents/repayments";
import { accountBalances } from "../../src/ledger/balances";
import { recordAdjustment } from "../../src/ledger/movements";
import { capitalReport } from "../../src/reporting/capital";
import { createDriver, createManager, db, mutationId, resetDatabase } from "../support/helpers";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { recordExpense } from "../../src/documents/expenses";
import { toBusinessDay as day } from "@mtm/domain";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * Advances leave the box and come back as receivables.
 *
 * The old writers treated every debt as a liability paid out on repayment —
 * which made granting cash to a driver shrink net worth twice and collecting it
 * shrink the cash box further. These tests pin the corrected cash flow.
 */

const DAY = day("2026-09-07");
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: DAY,
      account: "CASH",
      direction: "IN",
      amount: 200_000,
      reason: "float",
    },
    manager,
  );
});

describe("a driver advance", () => {
  it("replays as itself only when paid out of the same account", async () => {
    // The account an advance left lives on its ledger line, not on the debt:
    // a replay compared on the debt alone took one from the maintenance fund
    // for the same advance paid out of the cash box.
    const driver = await createDriver("Curie");
    const input = {
      type: "DRIVER_LOAN" as const,
      driverId: driver.id,
      initialAmount: 20_000,
      contractedOn: DAY,
      account: "CASH" as const,
      clientMutationId: mutationId(),
    };
    await createDebt(input, manager);

    await expect(createDebt(input, manager)).resolves.toMatchObject({ alreadyRecorded: true });
    await expect(
      createDebt({ ...input, account: "MAINTENANCE_FUND" }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
    expect(await db.ledgerEntry.count({ where: { kind: "LOAN" } })).toBe(1);
  });

  it("names the account it was paid from, for a correction to keep", async () => {
    // The correction form defaulted to the cash box: an advance paid out of
    // the maintenance fund was moved to cash by a correction of its note.
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "MAINTENANCE_FUND",
        direction: "IN",
        amount: 50_000,
        reason: "float",
      },
      manager,
    );
    const driver = await createDriver("Curie");
    const { debt: advance } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 20_000,
        contractedOn: DAY,
        account: "MAINTENANCE_FUND",
        clientMutationId: mutationId(),
      },
      manager,
    );
    const { debt: balance } = await createDebt(
      {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 50_000,
        contractedOn: DAY,
        clientMutationId: mutationId(),
      },
      manager,
    );

    expect(await getDebtAccount(advance.id)).toBe("MAINTENANCE_FUND");
    expect(await getDebtAccount(balance.id)).toBeNull();
  });

  it("leaves the cash box on open and returns on collection", async () => {
    const driver = await createDriver("Curie");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 80_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    expect((await accountBalances()).cash).toBe(120_000);
    expect(await db.ledgerEntry.count({ where: { debtId: debt.id, kind: "LOAN" } })).toBe(1);
    expect((await outstandingTotals()).advances).toBe(80_000);
    expect((await outstandingTotals()).supplier).toBe(0);

    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 30_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    expect((await accountBalances()).cash).toBe(150_000);
    expect((await outstandingTotals()).advances).toBe(50_000);

    const capital = await capitalReport(TODAY);
    // Cash 150k + advances 50k = same net worth as before the advance left.
    expect(capital.cashOnHand + capital.outstandingAdvances).toBe(200_000);
    expect(capital.outstandingDebts).toBe(0);
  });

  it("voids the LOAN disbursement when the advance is cancelled with no collections", async () => {
    const driver = await createDriver("Curie");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 40_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    await voidDebt(debt.id, "handed over the wrong amount", manager);
    expect((await accountBalances()).cash).toBe(200_000);
    expect((await outstandingTotals()).advances).toBe(0);
    expect(await db.ledgerEntry.count({ where: { debtId: debt.id } })).toBe(2);
  });

  it("replays an advance and a collection without doubling cash", async () => {
    const driver = await createDriver("Curie");
    const clientMutationId = mutationId();
    const first = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 25_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId,
      },
      manager,
    );
    const second = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 25_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId,
      },
      manager,
    );

    expect(first.alreadyRecorded).toBe(false);
    expect(second.alreadyRecorded).toBe(true);
    expect(second.debt.id).toBe(first.debt.id);
    expect((await accountBalances()).cash).toBe(175_000);

    const repaymentId = mutationId();
    const collected = await recordRepayment(
      {
        clientMutationId: repaymentId,
        debtId: first.debt.id,
        date: DAY,
        amount: 10_000,
        account: "CASH",
        note: "partial",
      },
      manager,
    );
    const replayed = await recordRepayment(
      {
        clientMutationId: repaymentId,
        debtId: first.debt.id,
        date: DAY,
        amount: 10_000,
        account: "CASH",
        note: "partial",
      },
      manager,
    );

    expect(collected.alreadyRecorded).toBe(false);
    expect(replayed.alreadyRecorded).toBe(true);
    expect((await accountBalances()).cash).toBe(185_000);
    expect((await outstandingTotals()).advances).toBe(15_000);
  });

  it("refuses to void while a collection is still live", async () => {
    const driver = await createDriver("Curie");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 40_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    const { debt: after } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 10_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    await expect(voidDebt(debt.id, "mistake", manager)).rejects.toMatchObject({
      messageKey: "debt.hasLiveRepayments",
    });

    await voidRepayment(after.repayments[0]!.id, "wrong collection", manager);
    await voidDebt(debt.id, "mistake", manager);
    expect((await accountBalances()).cash).toBe(200_000);
  });
});

describe("completing a thin expense", () => {
  it("lets supplier and description change without moving the amount", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 5_000,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );

    const updated = await updateExpenseDetails(
      {
        id: expense.id,
        description: "Fuel at Total",
        supplier: "Station Total",
        reason: "filled in later",
      },
      manager,
    );
    expect(updated.description).toBe("Fuel at Total");
    expect(updated.supplier).toBe("Station Total");
    expect(updated.amount).toBe(5_000);
    expect((await accountBalances()).cash).toBe(195_000);
  });

  it("refuses a driver advance recorded as an expense", async () => {
    await expect(
      recordExpense(
        {
          clientMutationId: mutationId(),
          date: DAY,
          category: "DRIVER_ADVANCE",
          amount: 10_000,
          account: "CASH",
          motorcycleId: null,
          description: "Advance",
          supplier: null,
        },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "expense.useDebtForAdvance" });
  });
});

describe("debt details", () => {
  it("lets due date and description change without moving cash", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 50_000,
        contractedOn: DAY,
        dueOn: null,
        description: "engine",
      },
      manager,
    );

    const updated = await updateDebtDetails(
      {
        id: debt.id,
        dueOn: day("2026-09-20"),
        description: "engine rebuild",
        reason: "due date set",
      },
      manager,
    );
    expect(updated.description).toBe("engine rebuild");
    expect(updated.dueOn?.toISOString().slice(0, 10)).toBe("2026-09-20");
    expect((await accountBalances()).cash).toBe(200_000);
  });

  it("keeps a repayment note on the collection", async () => {
    const driver = await createDriver("Curie");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        counterparty: driver.name,
        driverId: driver.id,
        initialAmount: 20_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );

    const { debt: after } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 5_000,
        account: "CASH",
        note: "cash from pocket",
      },
      manager,
    );
    expect(after.repayments[0]?.note).toBe("cash from pocket");
  });
});

describe("what was owed at the end of a day", () => {
  it("counts the debts contracted by then, less the live repayments dated by then", async () => {
    const supplier = (initialAmount: number, contractedOn: string) =>
      createDebt(
        {
          type: "SUPPLIER",
          counterparty: "Garage",
          initialAmount,
          contractedOn: day(contractedOn),
          clientMutationId: mutationId(),
        },
        manager,
      );
    const repay = (debtId: string, date: string, amount: number) =>
      recordRepayment(
        {
          clientMutationId: mutationId(),
          debtId,
          date: day(date),
          amount,
          account: "CASH",
        },
        manager,
      );
    const { debt } = await supplier(50_000, "2026-09-02");
    await supplier(10_000, "2026-09-06");
    await repay(debt.id, "2026-09-03", 20_000);
    await repay(debt.id, "2026-09-05", 5_000);
    const recorded = await repay(debt.id, "2026-09-04", 1_000);
    const typedTwice = recorded.debt.repayments.find((repayment) => repayment.amount === 1_000)!;
    await voidRepayment(typedTwice.id, "typed twice", manager);

    const on = (through: string) => outstandingTotals(day(through));
    expect(await on("2026-09-01")).toEqual({ supplier: 0, advances: 0 });
    expect(await on("2026-09-04")).toEqual({ supplier: 30_000, advances: 0 });
    expect(await on("2026-09-06")).toEqual({ supplier: 35_000, advances: 0 });
    expect(await outstandingTotals()).toEqual({ supplier: 35_000, advances: 0 });
  });
});
