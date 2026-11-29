import { beforeEach, describe, expect, it } from "vitest";
import { draftExpenseEntry, toBusinessDay } from "@mtm/domain";
import { refusedBy } from "../support/catalogue";
import {
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  storedLine,
  writtenRevenue,
} from "../support/helpers";

/**
 * A cost settled from a day's takings names that day: the same date, the
 * same motorcycle, no more than the takings, and paid from an account.
 * The row is posted, as any paid expense is. The database refuses the rest.
 */

const DAY = "2026-09-07";

beforeEach(async () => {
  await resetDatabase();
});

async function takings() {
  const manager = await createManager();
  const motorcycle = await createMotorcycle();
  const revenue = await writtenRevenue({
    motorcycleId: motorcycle.id,
    date: DAY,
    createdById: manager.id,
  });
  return { manager, motorcycle, revenue };
}

/** An expense settled from `revenue`, posted, as the writer would post it. */
async function settledFrom(
  revenue: { id: string; motorcycleId: string },
  createdById: string,
  over: {
    date?: string;
    amount?: number;
    motorcycleId?: string;
    account?: "CASH" | null;
    debtId?: string;
  } = {},
) {
  const date = toBusinessDay(over.date ?? DAY);
  const amount = over.amount ?? 1_000;
  const account = over.account === undefined ? "CASH" : over.account;
  await db.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        date: new Date(`${date}T00:00:00.000Z`),
        category: "FUEL",
        amount,
        account,
        debtId: over.debtId ?? null,
        description: "Fuel",
        motorcycleId: over.motorcycleId ?? revenue.motorcycleId,
        settledWithRevenueId: revenue.id,
        clientMutationId: mutationId(),
        createdById,
      },
    });
    if (account) {
      await tx.ledgerEntry.create({
        data: storedLine(draftExpenseEntry({ id: expense.id, date, amount, account }), createdById),
      });
    }
  });
}

describe("a cost paid from the day's takings", () => {
  it("is named in the posting check, and a matching posted row stands", async () => {
    const [fn] = await db.$queryRaw<{ src: string }[]>`
      SELECT prosrc AS src FROM pg_proc WHERE proname = 'check_record_is_posted'
    `;
    expect(fn?.src).toContain("expenses_from_takings_match_the_day");

    const { manager, revenue } = await takings();
    await settledFrom(revenue, manager.id);
    const row = await db.expense.findFirstOrThrow({ where: { settledWithRevenueId: revenue.id } });
    expect(row.amount).toBe(1_000);
  });

  it("refuses a cost of another day, another motorcycle, or more than the takings", async () => {
    const { manager, revenue } = await takings();
    const other = await createMotorcycle({ number: 2 });
    const mismatch = /expenses_from_takings_match_the_day/;

    await expect(settledFrom(revenue, manager.id, { date: "2026-09-08" })).rejects.toThrow(
      mismatch,
    );
    await expect(settledFrom(revenue, manager.id, { motorcycleId: other.id })).rejects.toThrow(
      mismatch,
    );
    await expect(settledFrom(revenue, manager.id, { amount: revenue.amount + 1 })).rejects.toThrow(
      mismatch,
    );
  });

  it("is paid from an account, never owed", async () => {
    const { manager, revenue } = await takings();
    const owed = await refusedBy("expenses_from_takings_is_paid");
    const debt = await db.debt.create({
      data: {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 1_000,
        contractedOn: new Date(`${DAY}T00:00:00.000Z`),
        clientMutationId: mutationId(),
      },
    });
    await expect(
      db.expense.create({
        data: {
          date: new Date(`${DAY}T00:00:00.000Z`),
          category: "FUEL",
          amount: 1_000,
          debtId: debt.id,
          description: "Fuel",
          motorcycleId: revenue.motorcycleId,
          settledWithRevenueId: revenue.id,
          clientMutationId: mutationId(),
          createdById: manager.id,
        },
      }),
    ).rejects.toThrow(owed);
  });
});
