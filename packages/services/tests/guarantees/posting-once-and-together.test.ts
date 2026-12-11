import { beforeEach, describe, expect, it } from "vitest";
import { type Prisma, isUniqueViolation } from "@mtm/database";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { recordContribution, voidContribution } from "../../src/documents/contributions";
import { recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import type { Actor } from "../../src/shared/actor";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  writtenContribution,
  writtenRevenue,
} from "../support/helpers";

/**
 * A line is posted once, a transfer is one day's, and the debit behind a
 * contribution is written with it — refused at the database, whoever writes.
 *
 * The services already hold each rule: the posting lock, one call posting a
 * movement's legs, a contribution written with its transfer. These write
 * around them, the way a maintenance script would, and meet the database's
 * own refusal.
 */

const DAY = toBusinessDay("2026-09-07");
const day = businessDayToDate(DAY);

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** What a promise was refused with. */
async function refusalOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a refusal");
}

describe("a record's line is posted once", () => {
  const expenseLine = (expenseId: string) =>
    ({
      account: "CASH",
      amount: -4_000,
      date: day,
      kind: "EXPENSE",
      expenseId,
    }) satisfies Prisma.LedgerEntryCreateManyInput;

  function expenseWith(lines: (expenseId: string) => Prisma.LedgerEntryCreateManyInput[]) {
    return db.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          date: day,
          category: "FUEL",
          amount: 4_000,
          account: "CASH",
          description: "Fuel",
          clientMutationId: mutationId(),
        },
      });
      await tx.ledgerEntry.createMany({ data: lines(expense.id) });
      return expense;
    });
  }

  it("refuses a second copy in the transaction that writes the record, by its index", async () => {
    const error = await refusalOf(expenseWith((id) => [expenseLine(id), expenseLine(id)]));
    expect(isUniqueViolation(error, "ledger_entries_expense_is_posted_once")).toBe(true);
    expect(await db.expense.count()).toBe(0);
  });

  it("refuses a second copy added once the record stands", async () => {
    const expense = await expenseWith((id) => [expenseLine(id)]);
    const error = await refusalOf(db.ledgerEntry.create({ data: expenseLine(expense.id) }));
    expect(isUniqueViolation(error, "ledger_entries_expense_is_posted_once")).toBe(true);
  });

  it("refuses a second line of a day's takings on the same account, and only on it", async () => {
    const motorcycle = await createMotorcycle();
    const revenue = await writtenRevenue({
      motorcycleId: motorcycle.id,
      cashShare: 5_000,
      maintenanceShare: 1_000,
    });
    const error = await refusalOf(
      db.ledgerEntry.create({
        data: { account: "CASH", amount: 5_000, date: day, kind: "REVENUE", revenueId: revenue.id },
      }),
    );
    expect(isUniqueViolation(error, "ledger_entries_revenue_is_posted_once")).toBe(true);
    expect(await db.ledgerEntry.count({ where: { revenueId: revenue.id } })).toBe(2);
  });

  it("refuses both of two writers racing to add a second line", async () => {
    const expense = await expenseWith((id) => [expenseLine(id)]);
    const outcomes = await Promise.allSettled([
      db.ledgerEntry.create({ data: expenseLine(expense.id) }),
      db.ledgerEntry.create({ data: expenseLine(expense.id) }),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(await db.ledgerEntry.count({ where: { expenseId: expense.id } })).toBe(1);
  });

  it("has an index for every kind of record a line documents", async () => {
    const rows = await db.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'ledger_entries' AND indexname LIKE '%\\_is\\_posted\\_once'
      ORDER BY indexname
    `;
    expect(rows.map((row) => row.indexname)).toEqual([
      "ledger_entries_cash_count_is_posted_once",
      "ledger_entries_contribution_is_posted_once",
      "ledger_entries_expense_is_posted_once",
      "ledger_entries_loan_is_posted_once",
      "ledger_entries_payout_is_posted_once",
      "ledger_entries_repayment_is_posted_once",
      "ledger_entries_revenue_is_posted_once",
      "ledger_entries_sale_is_posted_once",
    ]);
  });
});

describe("a transfer's two legs are posted on one day, about one day", () => {
  const leg = (
    groupId: string,
    account: "CASH" | "MAINTENANCE_FUND",
    amount: number,
    on: string,
    about: string | null = null,
  ) =>
    ({
      account,
      amount,
      date: businessDayToDate(toBusinessDay(on)),
      occurredOn: about ? businessDayToDate(toBusinessDay(about)) : null,
      kind: "TRANSFER",
      note: "top-up",
      groupId,
    }) satisfies Prisma.LedgerEntryCreateManyInput;

  it("refuses, at commit, legs posted on two days", async () => {
    const groupId = mutationId();
    await expect(
      db.ledgerEntry.createMany({
        data: [
          leg(groupId, "CASH", -4_000, "2026-09-07"),
          leg(groupId, "MAINTENANCE_FUND", 4_000, "2026-09-08"),
        ],
      }),
    ).rejects.toThrow(/two legs are posted on one day, about one day/);
    expect(await db.ledgerEntry.count({ where: { groupId } })).toBe(0);
  });

  it("refuses, at commit, legs posted together about two days", async () => {
    const groupId = mutationId();
    await expect(
      db.ledgerEntry.createMany({
        data: [
          leg(groupId, "CASH", -4_000, "2026-09-08", "2026-09-06"),
          leg(groupId, "MAINTENANCE_FUND", 4_000, "2026-09-08", "2026-09-07"),
        ],
      }),
    ).rejects.toThrow(/two legs are posted on one day, about one day/);
  });

  it("accepts a transfer and its void as the services write them", async () => {
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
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
});

describe("the foreign transfer behind a contribution is written with it", () => {
  const debit = { currencyCode: "EUR", amount: 15_000, fees: 300, minorUnitExponent: 2 };

  it("accepts it written with the contribution, before the line", async () => {
    const partner = await createPartner();
    const contribution = await writtenContribution({ partnerId: partner.id, transfer: debit });
    expect(contribution.transfer?.amount).toBe(15_000);
  });

  it("refuses one added once the contribution is in the books", async () => {
    const partner = await createPartner();
    const { contribution } = await recordContribution(
      { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 100_000 },
      manager,
    );
    await expect(
      db.contributionTransfer.create({ data: { contributionId: contribution.id, ...debit } }),
    ).rejects.toThrow(/written with it, before it is posted/);
    expect(await db.contributionTransfer.count()).toBe(0);
  });

  it("refuses one added in the contribution's own transaction after its line", async () => {
    const partner = await createPartner();
    await expect(
      db.$transaction(async (tx) => {
        const contribution = await tx.contribution.create({
          data: {
            date: day,
            partnerId: partner.id,
            amount: 100_000,
            clientMutationId: mutationId(),
          },
        });
        await tx.ledgerEntry.create({
          data: {
            account: "CASH",
            amount: 100_000,
            date: day,
            kind: "CONTRIBUTION",
            contributionId: contribution.id,
          },
        });
        await tx.contributionTransfer.create({
          data: { contributionId: contribution.id, ...debit },
        });
      }),
    ).rejects.toThrow(/written with it, before it is posted/);
    expect(await db.contribution.count()).toBe(0);
  });

  it("refuses one on a voided contribution", async () => {
    const partner = await createPartner();
    const { contribution } = await recordContribution(
      { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 100_000 },
      manager,
    );
    await voidContribution(contribution.id, "sent twice", manager);
    await expect(
      db.contributionTransfer.create({ data: { contributionId: contribution.id, ...debit } }),
    ).rejects.toThrow(/voided contribution takes no foreign transfer/);
  });
});
