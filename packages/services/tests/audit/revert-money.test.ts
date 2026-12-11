import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { correctContribution, recordContribution } from "../../src/documents/contributions";
import { correctPayout, recordPayout } from "../../src/documents/payouts";
import { correctMotorcycleSale, recordMotorcycleSale } from "../../src/documents/sales";
import { correctRevenue, voidRevenue } from "../../src/documents/revenues";
import { recordExpense, correctExpense } from "../../src/documents/expenses";
import { createDebt, correctDebt } from "../../src/documents/debts";
import { recordRepayment, correctRepayment } from "../../src/documents/repayments";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Reverting a money document: the live record of its lineage is voided and a
 * successor written from the snapshot the event kept, under the same lineage,
 * as a REVERT — once, however often it is asked.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

describe("reverting a correction", () => {
  it("restores the prior amount under the same lineage and audits REVERT", async () => {
    const motorcycle = await createMotorcycle();
    const original = await takings(manager, motorcycle.id, DAY, 6_000);
    const { revenue: corrected } = await correctRevenue(
      original.id,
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

    const history = await trailOf("Revenue", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "go back to six", manager);

    const live = await db.revenue.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(6_000);
    expect(live.id).not.toBe(corrected.id);

    const after = await trailOf("Revenue", corrected.lineageId);
    expect(after.map((event) => event.action)).toContain("REVERT");
  });
});

describe("reverting other money documents", () => {
  it("restores an expense amount under the same lineage", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    );
    const { expense: corrected } = await correctExpense(
      expense.id,
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 3_000,
        account: "CASH",
        description: "Fuel",
      },
      "misread the pump",
      manager,
    );
    const history = await trailOf("Expense", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "pump was right", manager);

    const live = await db.expense.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(2_000);

    // The REVERT keeps what it replaced, and can itself be reverted.
    const revert = (await trailOf("Expense", corrected.lineageId)).find(
      (event) => event.action === "REVERT",
    )!;
    expect(revert.before).toMatchObject({ id: corrected.id, amount: 3_000 });
    await revertChange(revert.id, "pump was wrong after all", manager);
    const again = await db.expense.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(again.amount).toBe(3_000);
  });

  it("restores a pure void of a day's takings", async () => {
    const motorcycle = await createMotorcycle({ number: 2 });
    const revenue = await takings(manager, motorcycle.id, DAY, 6_000);
    await voidRevenue(revenue.id, "typed twice", manager);

    const history = await trailOf("Revenue", revenue.lineageId ?? revenue.id);
    const voidEvent = history.find((event) => event.action === "VOID")!;
    await revertChange(voidEvent.id, "it was the only entry", manager);

    const live = await db.revenue.findFirstOrThrow({
      where: { lineageId: revenue.lineageId ?? revenue.id, voidedAt: null },
    });
    expect(live.amount).toBe(6_000);
  });

  it("restores a driver advance under the same lineage", async () => {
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
    const driver = await createDriver("Curie");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 20_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    const { debt: corrected } = await correctDebt(
      debt.id,
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 25_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      "counted wrong",
      manager,
    );
    const history = await trailOf("Debt", corrected.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "first amount was right", manager);

    const live = await db.debt.findFirstOrThrow({
      where: { lineageId: corrected.lineageId, voidedAt: null },
    });
    expect(live.initialAmount).toBe(20_000);
  });

  it("restores a repayment under the same lineage", async () => {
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
    const driver = await createDriver("Meitner");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 50_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    const repaymentMutationId = mutationId();
    await recordRepayment(
      {
        clientMutationId: repaymentMutationId,
        debtId: debt.id,
        date: DAY,
        amount: 10_000,
        account: "CASH",
      },
      manager,
    );
    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: repaymentMutationId },
    });
    await correctRepayment(
      repayment.id,
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 12_000,
        account: "CASH",
      },
      "miscounted the notes",
      manager,
    );
    const history = await trailOf("Repayment", repayment.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    await revertChange(correctEvent.id, "ten was right", manager);

    const live = await db.repayment.findFirstOrThrow({
      where: { lineageId: repayment.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(10_000);
  });

  it("leaves the live repayment standing when restoring the old one is refused", async () => {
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
    const driver = await createDriver("Meitner");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 10_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    const first = mutationId();
    await recordRepayment(
      { clientMutationId: first, debtId: debt.id, date: DAY, amount: 6_000, account: "CASH" },
      manager,
    );
    const repayment = await db.repayment.findUniqueOrThrow({ where: { clientMutationId: first } });
    await correctRepayment(
      repayment.id,
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 4_000,
        account: "CASH",
      },
      "miscounted the notes",
      manager,
    );
    // The rest of the debt is repaid: six again would be more than is owed.
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 6_000,
        account: "CASH",
      },
      manager,
    );
    const history = await trailOf("Repayment", repayment.lineageId);
    const correctEvent = history.find((event) => event.action === "CORRECT")!;
    const cashBefore = await db.ledgerEntry.aggregate({
      where: { account: "CASH" },
      _sum: { amount: true },
    });

    await expect(revertChange(correctEvent.id, "six was right", manager)).rejects.toMatchObject({
      messageKey: "debt.exceedsOutstanding",
    });

    const live = await db.repayment.findFirstOrThrow({
      where: { lineageId: repayment.lineageId, voidedAt: null },
    });
    expect(live.amount).toBe(4_000);
    const cashAfter = await db.ledgerEntry.aggregate({
      where: { account: "CASH" },
      _sum: { amount: true },
    });
    expect(cashAfter._sum.amount).toBe(cashBefore._sum.amount);
  });
});

/**
 * One money document of each kind, recorded and then corrected: what a
 * revert of that correction must put back, and where to read it.
 */
interface Corrected {
  readonly lineageId: string;
  /** The CORRECT event a revert undoes. */
  readonly correction: string;
  /** What the revert restores. */
  readonly original: number;
  /** The amounts of the lineage's live rows. */
  live(): Promise<number[]>;
  /** How many rows the lineage holds, voided ones included. */
  rows(): Promise<number>;
}

/** The CORRECT event on a lineage's trail. */
async function correctionOn(entity: Parameters<typeof trailOf>[0], lineageId: string) {
  const event = (await trailOf(entity, lineageId)).find((one) => one.action === "CORRECT");
  if (!event) throw new Error(`No correction on ${entity} ${lineageId}`);
  return event.id;
}

/** Enough cash in the box for any money going out below. */
async function float(): Promise<void> {
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: DAY,
      account: "CASH",
      direction: "IN",
      amount: 1_000_000,
      reason: "float",
    },
    manager,
  );
}

const KINDS: readonly (readonly [string, () => Promise<Corrected>])[] = [
  [
    "a day's takings",
    async () => {
      const motorcycle = await createMotorcycle();
      const original = await takings(manager, motorcycle.id, DAY, 6_000);
      const revenue = { motorcycleId: motorcycle.id, date: DAY, type: "FULL_DAY" as const };
      await correctRevenue(
        original.id,
        { ...revenue, clientMutationId: mutationId(), amount: 7_000 },
        "miscounted",
        manager,
      );
      const lineageId = original.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Revenue", lineageId),
        original: 6_000,
        live: async () =>
          (await db.revenue.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.revenue.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "an expense",
    async () => {
      const fuel = {
        date: DAY,
        category: "FUEL" as const,
        account: "CASH" as const,
        description: "Fuel",
      };
      const { expense } = await recordExpense(
        { ...fuel, clientMutationId: mutationId(), amount: 2_000 },
        manager,
      );
      await correctExpense(
        expense.id,
        { ...fuel, clientMutationId: mutationId(), amount: 3_000 },
        "misread the pump",
        manager,
      );
      const lineageId = expense.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Expense", lineageId),
        original: 2_000,
        live: async () =>
          (await db.expense.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.expense.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "a partner's contribution",
    async () => {
      const partner = await createPartner();
      const given = { partnerId: partner.id, date: DAY };
      const { contribution } = await recordContribution(
        { ...given, clientMutationId: mutationId(), amount: 100_000 },
        manager,
      );
      await correctContribution(
        contribution.id,
        { ...given, clientMutationId: mutationId(), amount: 120_000 },
        "bank credited more",
        manager,
      );
      const lineageId = contribution.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Contribution", lineageId),
        original: 100_000,
        live: async () =>
          (await db.contribution.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.contribution.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "a repayment",
    async () => {
      const driver = await createDriver("Meitner");
      const { debt } = await createDebt(
        {
          type: "DRIVER_LOAN",
          driverId: driver.id,
          initialAmount: 50_000,
          contractedOn: DAY,
          account: "CASH",
          clientMutationId: mutationId(),
        },
        manager,
      );
      const paid = { debtId: debt.id, date: DAY, account: "CASH" as const };
      const clientMutationId = mutationId();
      await recordRepayment({ ...paid, clientMutationId, amount: 10_000 }, manager);
      const repayment = await db.repayment.findUniqueOrThrow({ where: { clientMutationId } });
      await correctRepayment(
        repayment.id,
        { ...paid, clientMutationId: mutationId(), amount: 12_000 },
        "miscounted the notes",
        manager,
      );
      const lineageId = repayment.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Repayment", lineageId),
        original: 10_000,
        live: async () =>
          (await db.repayment.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.repayment.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "a driver advance",
    async () => {
      const driver = await createDriver("Curie");
      const advance = {
        type: "DRIVER_LOAN" as const,
        driverId: driver.id,
        contractedOn: DAY,
        account: "CASH" as const,
      };
      const { debt } = await createDebt(
        { ...advance, clientMutationId: mutationId(), initialAmount: 20_000 },
        manager,
      );
      await correctDebt(
        debt.id,
        { ...advance, clientMutationId: mutationId(), initialAmount: 25_000 },
        "counted wrong",
        manager,
      );
      const lineageId = debt.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Debt", lineageId),
        original: 20_000,
        live: async () =>
          (await db.debt.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.initialAmount,
          ),
        rows: () => db.debt.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "a motorcycle's sale",
    async () => {
      const motorcycle = await createMotorcycle({ number: 3, purchasePrice: 500_000 });
      await db.motorcycle.update({
        where: { id: motorcycle.id },
        data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
      });
      const sold = { motorcycleId: motorcycle.id, date: DAY, account: "CASH" as const, note: null };
      const { sale } = await recordMotorcycleSale(
        { ...sold, clientMutationId: mutationId(), amount: 300_000 },
        manager,
      );
      await correctMotorcycleSale(
        sale.id,
        { ...sold, clientMutationId: mutationId(), amount: 320_000 },
        "buyer paid more",
        manager,
      );
      const lineageId = sale.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Sale", lineageId),
        original: 300_000,
        live: async () =>
          (await db.motorcycleSale.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.motorcycleSale.count({ where: { lineageId } }),
      };
    },
  ],
  [
    "a partner's payout",
    async () => {
      const partner = await createPartner("payout@test.local");
      const paid = { partnerId: partner.id, date: DAY, account: "CASH" as const };
      const { payout } = await recordPayout(
        { ...paid, clientMutationId: mutationId(), amount: 50_000 },
        manager,
      );
      await correctPayout(
        payout.id,
        { ...paid, clientMutationId: mutationId(), amount: 60_000 },
        "wrong share",
        manager,
      );
      const lineageId = payout.lineageId;
      return {
        lineageId,
        correction: await correctionOn("Payout", lineageId),
        original: 50_000,
        live: async () =>
          (await db.payout.findMany({ where: { lineageId, voidedAt: null } })).map(
            (row) => row.amount,
          ),
        rows: () => db.payout.count({ where: { lineageId } }),
      };
    },
  ],
];

describe("a money revert sent twice", () => {
  it("covers every kind of money document", () => {
    expect(KINDS).toHaveLength(7);
  });

  describe.each(KINDS)("on %s", (_kind, arrange) => {
    beforeEach(float);

    it("is answered the second time, not refused as a second void", async () => {
      const corrected = await arrange();

      await revertChange(corrected.correction, "it was right before", manager);
      await expect(
        revertChange(corrected.correction, "it was right before", manager),
      ).resolves.toBeUndefined();

      // The original and the correction voided, one successor standing.
      expect(await corrected.live()).toEqual([corrected.original]);
      expect(await corrected.rows()).toBe(3);
      expect(await db.auditEvent.count({ where: { action: "REVERT" } })).toBe(1);
    });

    it("answers two reverts racing each other as one", async () => {
      const corrected = await arrange();

      const outcomes = await Promise.allSettled([
        revertChange(corrected.correction, "it was right before", manager),
        revertChange(corrected.correction, "it was right before", manager),
      ]);

      expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await corrected.live()).toEqual([corrected.original]);
      expect(await corrected.rows()).toBe(3);
      expect(await db.auditEvent.count({ where: { action: "REVERT" } })).toBe(1);
    });
  });
});
