import { beforeEach, describe, expect, it } from "vitest";
import { type BusinessDay, debtPartyName, isOverdue, toBusinessDay } from "@mtm/domain";
import { Prisma } from "@mtm/database";
import {
  debtDue,
  debtHistory,
  getDebt,
  listOutstandingDebts,
  openAdvancesByDriver,
  outstandingDebtsByType,
} from "../../src/documents/debt-balances";
import { createDebt, voidDebt } from "../../src/documents/debts";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { accountBalances } from "../../src/ledger/balances";
import { recordAdjustment } from "../../src/ledger/movements";
import { createDriver, createManager, db, mutationId, resetDatabase } from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Debts after the fact: what a repayment may be dated, what a replay answers,
 * who an advance names, and what stays readable once a debt is settled or
 * cancelled.
 */

const OPENED = toBusinessDay("2026-09-07");
const DAY = OPENED;
let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: toBusinessDay("2026-09-01"),
      account: "CASH",
      direction: "IN",
      amount: 500_000,
      reason: "float",
    },
    manager,
  );
});

async function supplierDebt(amount = 50_000, counterparty = "Garage Curie", contractedOn = OPENED) {
  const { debt } = await createDebt(
    {
      type: "SUPPLIER",
      counterparty,
      initialAmount: amount,
      contractedOn,
      dueOn: null,
      description: null,
      clientMutationId: mutationId(),
    },
    manager,
  );
  return debt;
}

async function advance(driverId: string, amount = 40_000, contractedOn = OPENED) {
  const { debt } = await createDebt(
    {
      type: "DRIVER_LOAN",
      driverId,
      initialAmount: amount,
      contractedOn,
      account: "CASH",
      clientMutationId: mutationId(),
    },
    manager,
  );
  return debt;
}

function repayment(debtId: string, amount: number, date = OPENED, id = mutationId()) {
  return { clientMutationId: id, debtId, date, amount, account: "CASH" as const, note: null };
}

describe("recording a repayment", () => {
  it("refuses one dated before the debt was opened, and moves no cash", async () => {
    const driver = await createDriver("Curie");
    const debt = await advance(driver.id);
    const cashBefore = (await accountBalances()).cash;

    await expect(
      recordRepayment(repayment(debt.id, 10_000, toBusinessDay("2026-09-01")), manager),
    ).rejects.toMatchObject({
      messageKey: "debt.repaymentBeforeOpened",
      params: { day: OPENED },
    });
    expect((await accountBalances()).cash).toBe(cashBefore);
  });

  it("accepts one on the day the debt was opened", async () => {
    const debt = await supplierDebt();
    const { debt: after } = await recordRepayment(repayment(debt.id, 10_000, OPENED), manager);
    expect(after.repaid).toBe(10_000);
  });

  it("refuses more than is still owed, and says how much that is", async () => {
    const debt = await supplierDebt(50_000);
    await recordRepayment(repayment(debt.id, 30_000), manager);

    await expect(recordRepayment(repayment(debt.id, 25_000), manager)).rejects.toMatchObject({
      messageKey: "debt.exceedsOutstanding",
      params: { outstanding: 20_000 },
    });
  });

  it("answers a replay of a full collection as a duplicate, even while the first is still writing", async () => {
    const debt = await supplierDebt(50_000);
    const id = mutationId();

    const results = await Promise.allSettled([
      recordRepayment(repayment(debt.id, 50_000, OPENED, id), manager),
      recordRepayment(repayment(debt.id, 50_000, OPENED, id), manager),
      recordRepayment(repayment(debt.id, 50_000, OPENED, id), manager),
    ]);

    // Nobody is told the money they handed over was refused.
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    const outcomes = results.map((result) => (result.status === "fulfilled" ? result.value : null));
    expect(outcomes.filter((outcome) => outcome?.alreadyRecorded === false)).toHaveLength(1);
    expect(await db.repayment.count({ where: { debtId: debt.id } })).toBe(1);
    expect((await getDebt(debt.id)).outstanding).toBe(0);
  });
});

describe("who an advance names", () => {
  it("keeps no typed copy of the driver's name, which anonymising then removes everywhere", async () => {
    const driver = await createDriver("Marie Curie");
    const debt = await advance(driver.id);

    const stored = await db.debt.findUniqueOrThrow({ where: { id: debt.id } });
    expect(stored.counterparty).toBeNull();
    expect(debtPartyName(await getDebt(debt.id))).toBe("Marie Curie");

    await recordRepayment(repayment(debt.id, 40_000), manager);
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: new Date("2026-09-08") },
    });
    await anonymizeDriver(driver.id, manager, new Date());

    expect(debtPartyName(await getDebt(debt.id))).toBeNull();
  });

  it("ignores a name still sent with an advance by an older device, and replays the same", async () => {
    const driver = await createDriver("Pierre Curie");
    const input = {
      type: "DRIVER_LOAN" as const,
      counterparty: "Pierre Curie",
      driverId: driver.id,
      initialAmount: 10_000,
      contractedOn: OPENED,
      account: "CASH" as const,
      clientMutationId: mutationId(),
    };
    const first = await createDebt(input, manager);
    const second = await createDebt(input, manager);

    expect(first.debt.counterparty).toBeNull();
    expect(second.alreadyRecorded).toBe(true);
  });

  it("is refused by the database when a supplier names nobody or an advance names someone", async () => {
    const driver = await createDriver();
    await expect(
      db.$executeRaw(Prisma.sql`
        INSERT INTO debts (id, type, counterparty, "initialAmount", "contractedOn", "clientMutationId")
        VALUES (gen_random_uuid(), 'SUPPLIER', '  ', 1000, '2026-09-07', gen_random_uuid())
      `),
    ).rejects.toThrow(/debts_counterparty_matches_type/);
    await expect(
      db.$executeRaw(Prisma.sql`
        INSERT INTO debts (id, type, counterparty, "driverId", "initialAmount", "contractedOn", "clientMutationId")
        VALUES (gen_random_uuid(), 'DRIVER_LOAN', 'A name', ${driver.id}::uuid, 1000, '2026-09-07', gen_random_uuid())
      `),
    ).rejects.toThrow(/debts_counterparty_matches_type/);
  });

  it("shows on the driver what the driver still owes, advance by advance, oldest first", async () => {
    const [curie, bohr] = [await createDriver("Curie"), await createDriver("Bohr")];
    const later = await advance(curie.id, 10_000, toBusinessDay("2026-09-08"));
    const first = await advance(curie.id, 40_000, toBusinessDay("2026-09-02"));
    const settled = await advance(bohr.id, 5_000);
    await recordRepayment(repayment(first.id, 15_000), manager);
    await recordRepayment(repayment(settled.id, 5_000), manager);

    const owed = await openAdvancesByDriver();
    expect(owed.get(curie.id)).toEqual({
      outstanding: 35_000,
      count: 2,
      advances: [
        {
          debtId: first.id,
          kind: "ADVANCE",
          outstanding: 25_000,
          openedOn: toBusinessDay("2026-09-02"),
        },
        {
          debtId: later.id,
          kind: "ADVANCE",
          outstanding: 10_000,
          openedOn: toBusinessDay("2026-09-08"),
        },
      ],
    });
    expect(owed.has(bohr.id)).toBe(false);
  });
});

describe("the history of debts", () => {
  it("lists settled debts most recently settled first, bounded, with the full count", async () => {
    const early = await supplierDebt(10_000, "Early");
    const late = await supplierDebt(10_000, "Late");
    const open = await supplierDebt(10_000, "Open");
    await recordRepayment(repayment(late.id, 10_000, toBusinessDay("2026-09-10")), manager);
    await recordRepayment(repayment(early.id, 10_000, toBusinessDay("2026-09-08")), manager);
    await recordRepayment(repayment(open.id, 1_000, toBusinessDay("2026-09-09")), manager);

    const bounded = await debtHistory(1);
    expect(bounded.settledCount).toBe(2);
    expect(bounded.settled.map((debt) => debt.counterparty)).toEqual(["Late"]);

    const all = await debtHistory(1_000);
    expect(all.settled.map((debt) => debt.counterparty)).toEqual(["Late", "Early"]);
    expect((await listOutstandingDebts()).map((debt) => debt.counterparty)).toEqual(["Open"]);
  });

  it("keeps a cancelled debt and a cancelled repayment explicable: when, by whom, why", async () => {
    const wrong = await supplierDebt(20_000, "Opened in error");
    await voidDebt(wrong.id, "duplicate of the invoice", manager);

    const debt = await supplierDebt(20_000, "Real");
    const { debt: paid } = await recordRepayment(repayment(debt.id, 5_000), manager);
    await voidRepayment(paid.repayments[0]!.id, "wrong amount", manager);

    const history = await debtHistory(20);
    expect(history.voidedCount).toBe(1);
    expect(history.voided[0]).toMatchObject({
      counterparty: "Opened in error",
      voidReason: "duplicate of the invoice",
      voidedBy: { id: managerId },
    });

    const reopened = await getDebt(debt.id);
    expect(reopened.repaymentTrail.find((row) => row.voidedAt)).toMatchObject({
      voidReason: "wrong amount",
      voidedBy: { id: managerId },
    });
  });
});

describe("a void's reason", () => {
  it("is written on the reversing lines, where the journal reads it", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: OPENED,
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );
    await voidExpense(expense.id, "typed twice", manager);

    const reversal = await db.ledgerEntry.findFirstOrThrow({
      where: { expenseId: expense.id, reversesId: { not: null } },
    });
    expect(reversal.note).toBe("typed twice");
  });
});

describe("what is still owed, without the repayments behind it", () => {
  it("agrees with the full list, debt by debt, and leaves out what is settled or voided", async () => {
    const driver = await createDriver("Lise Meitner");
    const partly = await supplierDebt(50_000, "Garage Curie");
    await recordRepayment(repayment(partly.id, 20_000), manager);
    const settled = await supplierDebt(10_000, "Pièces Torricelli");
    await recordRepayment(repayment(settled.id, 10_000), manager);
    const voided = await supplierDebt(5_000, "Typed twice");
    await voidDebt(voided.id, "typed twice", manager);
    const lent = await advance(driver.id, 40_000);
    const cancelled = await recordRepayment(repayment(lent.id, 15_000), manager);
    await voidRepayment(cancelled.debt.repayments[0]!.id, "wrong amount", manager);
    await recordRepayment(repayment(lent.id, 5_000), manager);

    const lean = await listOutstandingDebts();

    expect(lean.map((debt) => debt.id).sort()).toEqual([partly.id, lent.id].sort());
    expect(lean.find((row) => row.id === lent.id)).toMatchObject({
      repaid: 5_000,
      outstanding: 35_000,
    });
    expect(debtPartyName(lean.find((row) => row.id === lent.id)!)).toBe("Lise Meitner");
    const detailed = await getDebt(lent.id);
    expect(detailed).toMatchObject({ repaid: 5_000, outstanding: 35_000 });
  });

  it("finds the same overdue debts as the full list", async () => {
    const late = await supplierDebt(50_000, "Garage Curie");
    await db.debt.update({
      where: { id: late.id },
      data: { dueOn: new Date("2026-09-08T00:00:00Z") },
    });
    await supplierDebt(20_000, "Not yet due");

    const asOf = toBusinessDay("2026-09-10");
    const lateIds = (
      debts: readonly {
        id: string;
        voidedAt: Date | null;
        isSettled: boolean;
        dueOn: Date | null;
      }[],
      day: BusinessDay,
    ) => debts.filter((debt) => isOverdue(debtDue(debt), day)).map((debt) => debt.id);
    expect(lateIds(await listOutstandingDebts(), asOf)).toEqual([late.id]);
  });
});

describe("what is owed, both ways, ranked", () => {
  it("splits suppliers from advances, late first then largest, with each side's sums", async () => {
    const driver = await createDriver("Lise Meitner");
    const small = await supplierDebt(10_000, "Small");
    const large = await supplierDebt(90_000, "Large");
    const late = await supplierDebt(5_000, "Late");
    await db.debt.update({
      where: { id: late.id },
      data: { dueOn: new Date("2026-09-08T00:00:00Z") },
    });
    const lent = await advance(driver.id, 40_000);
    await recordRepayment(repayment(lent.id, 15_000), manager);

    const { suppliers, advances } = await outstandingDebtsByType(toBusinessDay("2026-09-10"));

    expect(suppliers.debts.map((debt) => debt.id)).toEqual([late.id, large.id, small.id]);
    expect(suppliers.debts[0]?.standing).toEqual({ overdue: true, dueInDays: null });
    expect(suppliers).toMatchObject({ total: 105_000, lateCount: 1 });
    expect(advances.debts.map((debt) => debt.id)).toEqual([lent.id]);
    expect(advances).toMatchObject({ total: 25_000, lateCount: 0 });
  });
});

describe("which debts are late", () => {
  it("returns only unsettled debts past their due date", async () => {
    const { debt: overdue } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Parts",
        initialAmount: 40_000,
        contractedOn: toBusinessDay("2026-08-01"),
        dueOn: toBusinessDay("2026-08-15"),
        description: null,
        driverId: null,
      },
      manager,
    );
    const { debt: open } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Oil",
        initialAmount: 10_000,
        contractedOn: toBusinessDay("2026-09-01"),
        dueOn: toBusinessDay("2026-09-30"),
        description: null,
        driverId: null,
      },
      manager,
    );
    const { debt: settled } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Tyres",
        initialAmount: 5_000,
        contractedOn: toBusinessDay("2026-07-01"),
        dueOn: toBusinessDay("2026-07-10"),
        description: null,
        driverId: null,
      },
      manager,
    );
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: settled.id,
        date: DAY,
        amount: 5_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    const debts = [overdue, open, await getDebt(settled.id)];
    const found = debts.filter((debt) => isOverdue(debtDue(debt), DAY));
    expect(found.map((debt) => debt.id)).toEqual([overdue.id]);
  });
});

describe("what opening a debt does to the cash", () => {
  it("records a supplier debt without touching the cash box", async () => {
    const before = await accountBalances();
    const debt = await supplierDebt(80_000, "Garage");
    expect(debt.outstanding).toBe(80_000);
    expect(await accountBalances()).toEqual(before);
  });

  it("attributes an advance to a driver and takes the cash out of the box", async () => {
    const driver = await createDriver("Curie");
    const { cash } = await accountBalances();
    const debt = await advance(driver.id, 20_000);
    expect(debt.driver?.id).toBe(driver.id);
    expect((await accountBalances()).cash).toBe(cash - 20_000);

    const { debt: after } = await recordRepayment(repayment(debt.id, 5_000), manager);
    expect(after.outstanding).toBe(15_000);
    // Collecting an advance brings cash back in — opposite of a supplier repayment.
    expect((await accountBalances()).cash).toBe(cash - 15_000);
  });

  it("puts borrowed money in the box and owes it back, until it is repaid", async () => {
    const { cash } = await accountBalances();
    const { debt } = await createDebt(
      {
        type: "CASH_LOAN",
        counterparty: "Bohr",
        initialAmount: 80_000,
        contractedOn: OPENED,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    expect(debt.type).toBe("CASH_LOAN");
    expect(debt.outstanding).toBe(80_000);
    expect((await accountBalances()).cash).toBe(cash + 80_000);

    const { suppliers } = await outstandingDebtsByType(OPENED);
    expect(suppliers.debts.map((row) => row.id)).toContain(debt.id);
    expect(suppliers.total).toBeGreaterThanOrEqual(80_000);

    await recordRepayment(repayment(debt.id, 30_000), manager);
    expect((await getDebt(debt.id)).outstanding).toBe(50_000);
    expect((await accountBalances()).cash).toBe(cash + 50_000);
  });

  it("is refused by the database when a cash loan names a driver or nobody", async () => {
    const driver = await createDriver();
    await expect(
      db.$executeRaw(Prisma.sql`
        INSERT INTO debts (id, type, counterparty, "driverId", "initialAmount", "contractedOn", "clientMutationId")
        VALUES (gen_random_uuid(), 'CASH_LOAN', 'Bohr', ${driver.id}::uuid, 1000, '2026-09-07', gen_random_uuid())
      `),
    ).rejects.toThrow(/debts_counterparty_matches_type/);
    await expect(
      db.$executeRaw(Prisma.sql`
        INSERT INTO debts (id, type, counterparty, "initialAmount", "contractedOn", "clientMutationId")
        VALUES (gen_random_uuid(), 'CASH_LOAN', '  ', 1000, '2026-09-07', gen_random_uuid())
      `),
    ).rejects.toThrow(/debts_counterparty_matches_type/);
  });
});
