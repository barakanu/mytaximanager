import { beforeEach, describe, expect, it } from "vitest";
import { type Prisma } from "@mtm/database";
import { OPERATION, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { voidExpense } from "../../src/documents/expenses";
import { recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import {
  asOwner,
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  resetDatabase,
  writtenContribution,
  writtenExpense,
  writtenRevenue,
} from "../support/helpers";

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

/**
 * What a ledger line may say: the shape its kind promises, the record it
 * documents, a reversal that mirrors what it cancels, and a transfer whose two
 * legs cancel out. Refused at the database, with no service in the way.
 */
beforeEach(resetDatabase);

describe("a reversal must mirror what it cancels", () => {
  async function seedEntry(amount: number) {
    return db.ledgerEntry.create({
      data: {
        account: "CASH",
        amount,
        date: businessDayToDate(toBusinessDay("2026-09-07")),
        kind: "ADJUSTMENT",
        note: "seed",
        groupId: crypto.randomUUID(),
      },
    });
  }

  it("accepts the exact opposite on the same account", async () => {
    const original = await seedEntry(5000);
    const reversal = await db.ledgerEntry.create({
      data: {
        account: "CASH",
        amount: -5000,
        date: businessDayToDate(toBusinessDay("2026-09-10")),
        kind: "REVERSAL",
        reversesId: original.id,
        groupId: original.groupId,
      },
    });
    expect(reversal.amount).toBe(-5000);
  });

  it("refuses a different amount", async () => {
    const original = await seedEntry(5000);
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: -4000,
          date: businessDayToDate(toBusinessDay("2026-09-10")),
          kind: "REVERSAL",
          reversesId: original.id,
        },
      }),
    ).rejects.toThrow(/opposite/i);
  });

  it("refuses a different account", async () => {
    const original = await seedEntry(5000);
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "MAINTENANCE_FUND",
          amount: -5000,
          date: businessDayToDate(toBusinessDay("2026-09-10")),
          kind: "REVERSAL",
          reversesId: original.id,
        },
      }),
    ).rejects.toThrow(/same account/i);
  });
});

describe("a transfer is two legs that cancel out, voided whole", () => {
  const day = businessDayToDate(toBusinessDay("2026-09-07"));
  const leg = (groupId: string, account: "CASH" | "MAINTENANCE_FUND", amount: number) => ({
    account,
    amount,
    date: day,
    kind: "TRANSFER" as const,
    note: "top-up",
    groupId,
  });

  it("accepts a transfer and its void as the services write them", async () => {
    const manager = await createManager();
    const { groupId } = await recordTransfer(
      {
        clientMutationId: crypto.randomUUID(),
        date: toBusinessDay("2026-09-07"),
        amount: 4_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      manager,
    );
    await voidLedgerGroup(groupId, "moved the wrong way", manager);
    expect(await db.ledgerEntry.count({ where: { groupId } })).toBe(4);
  });

  it("refuses, at commit, a single leg or two legs that do not cancel", async () => {
    await expect(
      db.ledgerEntry.create({ data: leg(crypto.randomUUID(), "CASH", -4_000) }),
    ).rejects.toThrow(/exactly two legs that cancel out/);

    const groupId = crypto.randomUUID();
    await expect(
      db.ledgerEntry.createMany({
        data: [leg(groupId, "CASH", -4_000), leg(groupId, "MAINTENANCE_FUND", 3_000)],
      }),
    ).rejects.toThrow(/exactly two legs that cancel out/);
  });

  it("refuses, at commit, one leg reversed and the other left standing", async () => {
    const groupId = crypto.randomUUID();
    await db.ledgerEntry.createMany({
      data: [leg(groupId, "CASH", -4_000), leg(groupId, "MAINTENANCE_FUND", 4_000)],
    });
    const cash = await db.ledgerEntry.findFirstOrThrow({ where: { groupId, account: "CASH" } });
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: 4_000,
          date: day,
          kind: "REVERSAL",
          note: "half a void",
          reversesId: cash.id,
          groupId,
        },
      }),
    ).rejects.toThrow(/voided whole/);
  });
});

describe("a ledger line has the shape its kind promises", () => {
  const day = businessDayToDate(toBusinessDay("2026-09-07"));

  /** A full day's takings, all to cash, written with their one line. */
  async function revenueRow() {
    const motorcycle = await createMotorcycle();
    return writtenRevenue({ motorcycleId: motorcycle.id, cashShare: TARGET, maintenanceShare: 0 });
  }

  async function cashLineOf(revenueId: string) {
    return db.ledgerEntry.findFirstOrThrow({ where: { revenueId, reversesId: null } });
  }

  it("refuses takings that name no revenue, and an expense that adds cash", async () => {
    await expect(
      db.ledgerEntry.create({
        data: { account: "CASH", amount: 5000, date: day, kind: "REVENUE" },
      }),
    ).rejects.toThrow(/ledger_entries_kind_has_its_shape/);
    await expect(
      db.ledgerEntry.create({
        data: { account: "CASH", amount: 5000, date: day, kind: "EXPENSE" },
      }),
    ).rejects.toThrow(/ledger_entries_kind_has_its_shape/);
  });

  it("refuses an adjustment without its reason", async () => {
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: 500,
          date: day,
          kind: "ADJUSTMENT",
          groupId: crypto.randomUUID(),
          note: "  ",
        },
      }),
    ).rejects.toThrow(/ledger_entries_kind_has_its_shape/);
  });

  it("refuses a supplier repayment that brings cash in", async () => {
    const debt = await db.debt.create({
      data: {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 10_000,
        contractedOn: day,
        clientMutationId: crypto.randomUUID(),
      },
    });
    await expect(
      db.$transaction(async (tx) => {
        const repayment = await tx.repayment.create({
          data: {
            debtId: debt.id,
            date: day,
            amount: 1_000,
            account: "CASH",
            clientMutationId: crypto.randomUUID(),
          },
        });
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: 1_000,
            date: day,
            kind: "REPAYMENT",
            repaymentId: repayment.id,
          },
        });
      }),
    ).rejects.toThrow(/pays cash out on what the fleet owes/);
  });

  it("refuses a reversal dated before its original, of another record, or of a reversal", async () => {
    const groupId = crypto.randomUUID();
    const original = await db.ledgerEntry.create({
      data: { account: "CASH", amount: 800, date: day, kind: "ADJUSTMENT", note: "x", groupId },
    });
    const mirror = { account: "CASH" as const, amount: -800, kind: "REVERSAL" as const };

    await expect(
      db.ledgerEntry.create({
        data: {
          ...mirror,
          date: businessDayToDate(toBusinessDay("2026-09-06")),
          reversesId: original.id,
          groupId,
        },
      }),
    ).rejects.toThrow(/dated before/);
    await expect(
      db.ledgerEntry.create({
        data: { ...mirror, date: day, reversesId: original.id, groupId: crypto.randomUUID() },
      }),
    ).rejects.toThrow(/same record/);

    const reversal = await db.ledgerEntry.create({
      data: { ...mirror, date: day, reversesId: original.id, groupId },
    });
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: 800,
          date: day,
          kind: "REVERSAL",
          reversesId: reversal.id,
          groupId,
        },
      }),
    ).rejects.toThrow(/cannot itself be reversed/);
  });

  it("refuses, at commit, a record's line reversed while the record stays live", async () => {
    const revenue = await revenueRow();
    const line = await cashLineOf(revenue.id);
    await expect(
      db.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: -TARGET,
          date: day,
          kind: "REVERSAL",
          reversesId: line.id,
          revenueId: revenue.id,
        },
      }),
    ).rejects.toThrow(/only be reversed by voiding the record/);
  });

  it("accepts both written together, in either order, in one transaction", async () => {
    const manager = await createManager();
    const revenue = await revenueRow();
    const line = await cashLineOf(revenue.id);
    await db.$transaction(async (tx) => {
      await tx.revenue.update({
        where: { id: revenue.id },
        data: {
          voidedAt: new Date(),
          voidReason: "typed twice",
          voidedById: manager.id,
        },
      });
      await tx.ledgerEntry.create({
        data: {
          account: "CASH",
          amount: -TARGET,
          date: day,
          kind: "REVERSAL",
          reversesId: line.id,
          revenueId: revenue.id,
        },
      });
    });
    expect(await db.ledgerEntry.count({ where: { revenueId: revenue.id } })).toBe(2);
  });

  it("refuses changing the foreign transfer behind a contribution", async () => {
    const partner = await createPartner("p@test.local");
    const contribution = await writtenContribution({
      partnerId: partner.id,
      transfer: { currencyCode: "EUR", amount: 15_000, fees: 300, minorUnitExponent: 2 },
    });
    await expect(
      db.contributionTransfer.update({
        where: { id: contribution.transfer!.id },
        data: { fees: 0 },
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asOwner(
        `UPDATE contribution_transfers SET fees = 0 WHERE id = ${literal(contribution.transfer!.id)}`,
      ),
    ).rejects.toThrow(/transfer behind a contribution cannot change/);
  });
});

describe("a ledger line tallies with the record it documents", () => {
  const DAY = toBusinessDay("2026-09-07");
  const day = businessDayToDate(DAY);

  /** An expense row and whatever lines `lines` writes for it, in one transaction. */
  function expenseWith(
    lines: (expenseId: string) => Prisma.LedgerEntryCreateManyInput[],
    overrides: Partial<Prisma.ExpenseUncheckedCreateInput> = {},
  ) {
    return db.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          date: day,
          category: "FUEL",
          amount: 4_000,
          account: "CASH",
          description: "Fuel",
          clientMutationId: crypto.randomUUID(),
          ...overrides,
        },
      });
      const data = lines(expense.id);
      if (data.length > 0) await tx.ledgerEntry.createMany({ data });
      return expense;
    });
  }

  const expenseLine = (expenseId: string, overrides: Partial<Prisma.LedgerEntryCreateManyInput>) =>
    ({
      account: "CASH",
      amount: -4_000,
      date: day,
      kind: "EXPENSE",
      expenseId,
      ...overrides,
    }) satisfies Prisma.LedgerEntryCreateManyInput;

  it("accepts the line a service would write", async () => {
    await expect(expenseWith((id) => [expenseLine(id, {})])).resolves.toBeTruthy();
  });

  it("refuses a line of another amount, or on another account", async () => {
    await expect(expenseWith((id) => [expenseLine(id, { amount: -5_000 })])).rejects.toThrow(
      /carries its record's amount and account/,
    );
    await expect(
      expenseWith((id) => [expenseLine(id, { account: "MAINTENANCE_FUND" })]),
    ).rejects.toThrow(/carries its record's amount and account/);
  });

  it("refuses a line about another day than its record's, earlier or later", async () => {
    await expect(
      expenseWith((id) => [
        expenseLine(id, { date: businessDayToDate(toBusinessDay("2026-09-08")) }),
      ]),
    ).rejects.toThrow(/about its record's own day/);
    await expect(
      expenseWith((id) => [expenseLine(id, {})], {
        date: businessDayToDate(toBusinessDay("2026-09-08")),
      }),
    ).rejects.toThrow(/about its record's own day/);
  });

  it("refuses, at commit, a record written without its lines, or with only some of them", async () => {
    await expect(expenseWith(() => [])).rejects.toThrow(
      /must be posted to the ledger in the same transaction/,
    );

    const motorcycle = await createMotorcycle();
    await expect(
      db.$transaction(async (tx) => {
        const revenue = await tx.revenue.create({
          data: {
            date: day,
            motorcycleId: motorcycle.id,
            amount: 6_000,
            type: "FULL_DAY",
            target: 6_000,
            cashShare: 5_000,
            maintenanceShare: 1_000,
            clientMutationId: crypto.randomUUID(),
          },
        });
        // The cash share alone: the maintenance fund never received its part.
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: 5_000,
            date: day,
            kind: "REVENUE",
            revenueId: revenue.id,
          },
        });
      }),
    ).rejects.toThrow(/must be posted to the ledger/);
    expect(await db.revenue.count()).toBe(0);
  });

  it("refuses a new line against a record already voided", async () => {
    const manager = await createManager();
    const expense = await writtenExpense({ amount: 4_000 });
    await voidExpense(expense.id, "typed twice", manager);
    await expect(db.ledgerEntry.create({ data: expenseLine(expense.id, {}) })).rejects.toThrow(
      /cannot be posted against a voided record/,
    );
  });

  it("refuses paying out a supplier balance when it is opened", async () => {
    await expect(
      db.$transaction(async (tx) => {
        const debt = await tx.debt.create({
          data: {
            type: "SUPPLIER",
            counterparty: "Garage",
            initialAmount: 10_000,
            contractedOn: day,
            clientMutationId: crypto.randomUUID(),
          },
        });
        await tx.ledgerEntry.create({
          data: { account: "CASH", amount: -10_000, date: day, kind: "LOAN", debtId: debt.id },
        });
      }),
    ).rejects.toThrow(/opens a driver advance or a cash loan, and nothing else/);
  });

  it("refuses a cash loan written without the money arriving", async () => {
    await expect(
      db.debt.create({
        data: {
          type: "CASH_LOAN",
          counterparty: "Bohr",
          initialAmount: 10_000,
          contractedOn: day,
          clientMutationId: crypto.randomUUID(),
        },
      }),
    ).rejects.toThrow(/must be posted to the ledger/);
  });

  it("refuses paying out a cash loan when it is opened", async () => {
    await expect(
      db.$transaction(async (tx) => {
        const debt = await tx.debt.create({
          data: {
            type: "CASH_LOAN",
            counterparty: "Bohr",
            initialAmount: 10_000,
            contractedOn: day,
            clientMutationId: crypto.randomUUID(),
          },
        });
        await tx.ledgerEntry.create({
          data: { account: "CASH", amount: -10_000, date: day, kind: "LOAN", debtId: debt.id },
        });
      }),
    ).rejects.toThrow(/must be posted to the ledger|carries its record's amount/);
  });

  it("refuses a driver advance written without the money leaving", async () => {
    const driver = await createDriver();
    await expect(
      db.debt.create({
        data: {
          type: "DRIVER_LOAN",
          driverId: driver.id,
          initialAmount: 10_000,
          contractedOn: day,
          clientMutationId: crypto.randomUUID(),
        },
      }),
    ).rejects.toThrow(/must be posted to the ledger/);
  });

  it("refuses booking a driver advance as an expense", async () => {
    await expect(
      expenseWith((id) => [expenseLine(id, {})], { category: "DRIVER_ADVANCE" }),
    ).rejects.toThrow(/recorded as a debt, not as an expense/);
  });
});
