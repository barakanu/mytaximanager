import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { AUDITED_COLUMNS, type AuditEntityType } from "../../src/audit/columns";
import { snapshotFor } from "../../src/audit/events";
import { revertChange } from "../../src/audit/revert";
import { correctContribution, recordContribution } from "../../src/documents/contributions";
import { correctDebt, createDebt, updateDebtDetails } from "../../src/documents/debts";
import { correctExpense, recordExpense, voidExpense } from "../../src/documents/expenses";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { correctPayout, recordPayout } from "../../src/documents/payouts";
import { correctRepayment, recordRepayment } from "../../src/documents/repayments";
import { correctRevenue } from "../../src/documents/revenues";
import { correctMotorcycleSale, recordMotorcycleSale } from "../../src/documents/sales";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import type { Actor } from "../../src/shared/actor";
import {
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
  trailOf,
} from "../support/helpers";
import { TODAY } from "../support/clock";

/**
 * The trail keeps what `AUDITED_COLUMNS` says it keeps, and nothing else.
 *
 * The table decides, column by column, what reaches the append-only trail: a
 * recorded column is copied, a derived one leaves only `hadX`, an omitted one
 * never arrives. It used to be a description — a void wrote the whole row, the
 * mutation id and the author with it. These write every kind of VOID, CORRECT
 * and REVERT through the services and read back what the trail holds.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** Every key a snapshot of this entity may carry. */
function allowedKeys(entityType: AuditEntityType): Set<string> {
  const keys = new Set<string>();
  for (const [column, disposition] of Object.entries(AUDITED_COLUMNS[entityType])) {
    if (disposition === "recorded") keys.add(column);
    if (disposition === "derived") keys.add(`had${column[0]!.toUpperCase()}${column.slice(1)}`);
  }
  return keys;
}

/** The columns that must never reach the trail, raw. */
function forbiddenKeys(entityType: AuditEntityType): string[] {
  return Object.entries(AUDITED_COLUMNS[entityType])
    .filter(([, disposition]) => disposition !== "recorded")
    .map(([column]) => column);
}

function keysOf(snapshot: unknown): string[] {
  return snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? Object.keys(snapshot)
    : [];
}

async function everySnapshot(): Promise<
  { entityType: AuditEntityType; action: string; keys: string[] }[]
> {
  const events = await db.auditEvent.findMany({
    where: { action: { in: ["VOID", "CORRECT", "REVERT"] } },
    select: { entityType: true, action: true, before: true, after: true },
  });
  return events.flatMap((event) =>
    [event.before, event.after].map((snapshot) => ({
      entityType: event.entityType as AuditEntityType,
      action: event.action,
      keys: keysOf(snapshot),
    })),
  );
}

describe("snapshotFor", () => {
  it("copies what is recorded, says only whether a derived column held anything, and drops the rest", () => {
    expect(
      snapshotFor("Driver", {
        id: "d1",
        name: "Ada",
        phone: null,
        notes: "",
        status: "ACTIVE",
        joinedOn: new Date("2026-01-01T00:00:00.000Z"),
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toEqual({
      id: "d1",
      hadName: true,
      hadPhone: false,
      hadNotes: false,
      status: "ACTIVE",
      joinedOn: "2026-01-01T00:00:00.000Z",
    });
  });

  it("keeps a bigint as its digits", () => {
    expect(snapshotFor("Operation", { pegScaled: 655_957_000n })).toEqual({
      pegScaled: "655957000",
    });
  });
});

describe("every void, correction and revert honours the table", () => {
  it("writes no omitted or derived column into the trail, for every money document", async () => {
    const partner = await createPartner();
    const motorcycle = await createMotorcycle();

    // Takings: recorded, corrected, the correction reverted.
    const revenue = await takings(manager, motorcycle.id, DAY, 6_000);
    await correctRevenue(
      revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 7_000,
        type: "FULL_DAY",
      },
      "miscounted",
      manager,
    );
    const [correction] = (await trailOf("Revenue", revenue.lineageId)).filter(
      (event) => event.action === "CORRECT",
    );
    await revertChange(correction!.id, "it was six", manager);

    // An expense: recorded, corrected, voided, its wording updated first.
    const { expense } = await recordExpense(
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
    await updateExpenseDetails(
      { id: expense.id, supplier: "Station", description: "Fuel, full", reason: "receipt" },
      manager,
    );
    const { expense: corrected } = await correctExpense(
      expense.id,
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 4_500,
        account: "CASH",
        description: "Fuel, full",
      },
      "receipt says more",
      manager,
    );
    await voidExpense(corrected.id, "entered twice", manager);

    // Capital, a supplier balance and its repayment, each corrected.
    const { contribution } = await recordContribution(
      { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 100_000 },
      manager,
    );
    await correctContribution(
      contribution.id,
      { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 90_000 },
      "fees",
      manager,
    );
    const { payout } = await recordPayout(
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 10_000,
        account: "CASH",
      },
      manager,
    );
    await correctPayout(
      payout.id,
      {
        clientMutationId: mutationId(),
        partnerId: partner.id,
        date: DAY,
        amount: 12_000,
        account: "CASH",
      },
      "typo",
      manager,
    );
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 50_000,
        contractedOn: DAY,
      },
      manager,
    );
    await updateDebtDetails(
      { id: debt.id, dueOn: addDays(DAY, 30), description: "brakes", reason: "invoice came" },
      manager,
    );
    const { debt: correctedDebt } = await correctDebt(
      debt.id,
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 55_000,
        contractedOn: DAY,
      },
      "invoice",
      manager,
    );
    const { debt: repaid } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: correctedDebt.id,
        date: DAY,
        amount: 5_000,
        account: "CASH",
      },
      manager,
    );
    await correctRepayment(
      repaid.repayments[0]!.id,
      {
        clientMutationId: mutationId(),
        debtId: correctedDebt.id,
        date: DAY,
        amount: 6_000,
        account: "CASH",
      },
      "counted again",
      manager,
    );

    // A sale of a motorcycle that left, corrected.
    const sold = await createMotorcycle({ number: 2 });
    await db.motorcycle.update({
      where: { id: sold.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-09-07T00:00:00.000Z") },
    });
    const { sale } = await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: sold.id,
        date: DAY,
        amount: 200_000,
        account: "CASH",
      },
      manager,
    );
    await correctMotorcycleSale(
      sale.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: sold.id,
        date: DAY,
        amount: 210_000,
        account: "CASH",
      },
      "price",
      manager,
    );

    // A transfer voided: its legs are snapshots too.
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 1_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      manager,
    );
    await voidLedgerGroup(groupId, "wrong way", manager);

    const snapshots = await everySnapshot();
    const covered = new Set(snapshots.map((snapshot) => snapshot.entityType));
    expect([...covered].sort()).toEqual(
      [
        "Contribution",
        "Debt",
        "Expense",
        "LedgerGroup",
        "Payout",
        "Repayment",
        "Revenue",
        "Sale",
      ].sort(),
    );
    for (const { entityType, action, keys } of snapshots) {
      if (entityType === "LedgerGroup") continue;
      const allowed = allowedKeys(entityType);
      const strays = keys.filter((key) => !allowed.has(key));
      expect({ entityType, action, strays }).toEqual({ entityType, action, strays: [] });
    }

    const [groupVoid] = await db.auditEvent.findMany({ where: { entityType: "LedgerGroup" } });
    const legs = (groupVoid!.before as { legs: unknown[] }).legs;
    for (const leg of legs) {
      for (const key of keysOf(leg)) expect(allowedKeys("LedgerGroup").has(key)).toBe(true);
    }

    // And, said the other way round, what the table omits is nowhere.
    for (const { entityType, keys } of snapshots) {
      for (const forbidden of forbiddenKeys(entityType)) expect(keys).not.toContain(forbidden);
    }
  });

  it("keeps every recorded fact of a corrected document, before and after", async () => {
    const motorcycle = await createMotorcycle();
    const revenue = await takings(manager, motorcycle.id, DAY, 6_000);
    await correctRevenue(
      revenue.id,
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 7_000,
        type: "FULL_DAY",
      },
      "miscounted",
      manager,
    );
    const correction = await db.auditEvent.findFirstOrThrow({ where: { action: "CORRECT" } });
    const recorded = [...allowedKeys("Revenue")].sort();
    expect(keysOf(correction.before).sort()).toEqual(recorded);
    expect(keysOf(correction.after).sort()).toEqual(recorded);
    expect(correction.before).toMatchObject({ amount: 6_000, voidedAt: null });
    expect(correction.after).toMatchObject({ amount: 7_000, correctsId: revenue.id });
  });

  it("writes master data back with the row it replaced, cut by the same table", async () => {
    const motorcycle = await createMotorcycle({ number: 4 });
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 4,
        make: "Test",
        model: null,
        plate: "AB-123-CD",
        status: "ACTIVE",
        acquiredOn: toBusinessDay("2026-01-01"),
        enteredServiceOn: toBusinessDay("2026-01-05"),
        leftServiceOn: null,
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "plate fitted",
      },
      manager,
      TODAY,
    );
    const [update] = await trailOf("Motorcycle", motorcycle.id);
    await revertChange(update!.id, "wrong motorcycle", manager);

    const revert = await db.auditEvent.findFirstOrThrow({ where: { action: "REVERT" } });
    const recorded = [...allowedKeys("Motorcycle")].sort();
    expect(keysOf(revert.before).sort()).toEqual(recorded);
    expect(keysOf(revert.after).sort()).toEqual(recorded);
    expect(revert.before).toMatchObject({ plate: "AB-123-CD" });
    expect(revert.after).toMatchObject({ plate: null });
  });
});
