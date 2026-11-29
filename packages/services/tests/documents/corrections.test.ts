import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import type { Prisma } from "@mtm/database";
import { AppError } from "@mtm/domain/errors";
import { businessDayToDate, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import {
  correctContribution,
  recordContribution,
  voidContribution,
} from "../../src/documents/contributions";
import { getDebt } from "../../src/documents/debt-balances";
import { correctDebt, createDebt, voidDebt } from "../../src/documents/debts";
import { correctRepayment, recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { correctExpense, recordExpense, voidExpense } from "../../src/documents/expenses";
import { accountBalances } from "../../src/ledger/balances";
import { getLedgerGroup } from "../../src/ledger/journal";
import { recordAdjustment, recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import { correctPayout, recordPayout, voidPayout } from "../../src/documents/payouts";
import { correctRevenue, voidRevenue } from "../../src/documents/revenues";
import {
  correctMotorcycleSale,
  recordMotorcycleSale,
  voidMotorcycleSale,
} from "../../src/documents/sales";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * Correcting a mistake.
 *
 * Every kind of record can be cancelled, and cancelling always works the same
 * way: the row is kept and flagged, the ledger gets the opposite of what the
 * row put there, and the correction carries today's date so a balance already
 * reported for a past date does not move.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("every kind of record voids the same way", () => {
  /** Records one of each kind; answers how to void it and what its lines are. */
  type Arranged = {
    readonly void: (reason: string) => Promise<void>;
    /** Replaces it with a successor of other figures, under a fresh mutation id. */
    readonly correct: (reason: string) => Promise<unknown>;
    readonly where: Prisma.LedgerEntryWhereInput;
    readonly row: () => Promise<{ voidedAt: Date | null; voidReason: string | null } | null>;
  };

  const everyKind: [string, () => Promise<Arranged>][] = [
    [
      "revenue",
      async () => {
        const motorcycle = await createMotorcycle();
        const revenue = await takings(manager, motorcycle.id, DAY);
        return {
          void: (reason) => voidRevenue(revenue.id, reason, manager),
          correct: (reason) =>
            correctRevenue(
              revenue.id,
              {
                clientMutationId: mutationId(),
                motorcycleId: motorcycle.id,
                date: DAY,
                amount: 7_000,
                type: "FULL_DAY",
              },
              reason,
              manager,
            ),
          where: { revenueId: revenue.id },
          row: () => db.revenue.findUnique({ where: { id: revenue.id } }),
        };
      },
    ],
    [
      "expense",
      async () => {
        const { expense } = await recordExpense(
          {
            clientMutationId: mutationId(),
            date: DAY,
            category: "FUEL",
            amount: 4_000,
            account: "MAINTENANCE_FUND",
            description: "Fuel",
          },
          manager,
        );
        return {
          void: (reason) => voidExpense(expense.id, reason, manager),
          correct: (reason) =>
            correctExpense(
              expense.id,
              {
                clientMutationId: mutationId(),
                date: DAY,
                category: "FUEL",
                amount: 4_500,
                account: "MAINTENANCE_FUND",
                description: "Fuel",
              },
              reason,
              manager,
            ),
          where: { expenseId: expense.id },
          row: () => db.expense.findUnique({ where: { id: expense.id } }),
        };
      },
    ],
    [
      "contribution",
      async () => {
        const partner = await createPartner();
        const { contribution } = await recordContribution(
          { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 90_000 },
          manager,
        );
        return {
          void: (reason) => voidContribution(contribution.id, reason, manager),
          correct: (reason) =>
            correctContribution(
              contribution.id,
              { clientMutationId: mutationId(), date: DAY, partnerId: partner.id, amount: 80_000 },
              reason,
              manager,
            ),
          where: { contributionId: contribution.id },
          row: () => db.contribution.findUnique({ where: { id: contribution.id } }),
        };
      },
    ],
    [
      "repayment",
      async () => {
        const { debt } = await createDebt(
          {
            clientMutationId: mutationId(),
            type: "SUPPLIER",
            counterparty: "Supplier",
            initialAmount: 50_000,
            contractedOn: DAY,
          },
          manager,
        );
        const { debt: repaid } = await recordRepayment(
          {
            clientMutationId: mutationId(),
            debtId: debt.id,
            date: DAY,
            amount: 20_000,
            account: "CASH",
          },
          manager,
        );
        const repaymentId = repaid.repayments[0]!.id;
        return {
          void: (reason) => voidRepayment(repaymentId, reason, manager),
          correct: (reason) =>
            correctRepayment(
              repaymentId,
              {
                clientMutationId: mutationId(),
                debtId: debt.id,
                date: DAY,
                amount: 10_000,
                account: "CASH",
              },
              reason,
              manager,
            ),
          where: { repaymentId },
          row: () => db.repayment.findUnique({ where: { id: repaymentId } }),
        };
      },
    ],
    [
      "driver advance",
      async () => {
        const driver = await createDriver();
        const { debt } = await createDebt(
          {
            clientMutationId: mutationId(),
            type: "DRIVER_LOAN",
            driverId: driver.id,
            initialAmount: 15_000,
            contractedOn: DAY,
            account: "CASH",
          },
          manager,
        );
        return {
          void: (reason) => voidDebt(debt.id, reason, manager),
          correct: (reason) =>
            correctDebt(
              debt.id,
              {
                clientMutationId: mutationId(),
                type: "DRIVER_LOAN",
                driverId: driver.id,
                initialAmount: 12_000,
                contractedOn: DAY,
                account: "CASH",
              },
              reason,
              manager,
            ),
          where: { debtId: debt.id },
          row: () => db.debt.findUnique({ where: { id: debt.id } }),
        };
      },
    ],
    [
      "sale",
      async () => {
        const motorcycle = await createMotorcycle({ number: 2 });
        await db.motorcycle.update({
          where: { id: motorcycle.id },
          data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
        });
        const { sale } = await recordMotorcycleSale(
          {
            clientMutationId: mutationId(),
            motorcycleId: motorcycle.id,
            date: DAY,
            amount: 300_000,
            account: "CASH",
          },
          manager,
        );
        return {
          void: (reason) => voidMotorcycleSale(sale.id, reason, manager),
          correct: (reason) =>
            correctMotorcycleSale(
              sale.id,
              {
                clientMutationId: mutationId(),
                motorcycleId: motorcycle.id,
                date: DAY,
                amount: 310_000,
                account: "CASH",
              },
              reason,
              manager,
            ),
          where: { saleId: sale.id },
          row: () => db.motorcycleSale.findUnique({ where: { id: sale.id } }),
        };
      },
    ],
    [
      "payout",
      async () => {
        const partner = await createPartner();
        const { payout } = await recordPayout(
          {
            clientMutationId: mutationId(),
            partnerId: partner.id,
            date: DAY,
            amount: 25_000,
            account: "MAINTENANCE_FUND",
          },
          manager,
        );
        return {
          void: (reason) => voidPayout(payout.id, reason, manager),
          correct: (reason) =>
            correctPayout(
              payout.id,
              {
                clientMutationId: mutationId(),
                partnerId: partner.id,
                date: DAY,
                amount: 20_000,
                account: "MAINTENANCE_FUND",
              },
              reason,
              manager,
            ),
          where: { payoutId: payout.id },
          row: () => db.payout.findUnique({ where: { id: payout.id } }),
        };
      },
    ],
  ];

  it.each(everyKind)(
    "a %s: kept, flagged, offset today, and voided once",
    async (_kind, arrange) => {
      const arranged = await arrange();
      const before = await accountBalances(DAY);

      await expect(arranged.void("recorded in error")).resolves.toBeUndefined();

      const today = TODAY;
      const lines = await db.ledgerEntry.findMany({ where: arranged.where });
      const originals = lines.filter((line) => line.kind !== "REVERSAL");
      const reversals = lines.filter((line) => line.kind === "REVERSAL");
      expect(originals.length).toBeGreaterThan(0);
      expect(reversals).toHaveLength(originals.length);
      expect(reversals.every((line) => dateToBusinessDay(line.date) === today)).toBe(true);
      expect(reversals.every((line) => line.note === "recorded in error")).toBe(true);
      expect(reversals.every((line) => line.createdById === managerId)).toBe(true);
      expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(0);
      expect(await accountBalances(DAY)).toEqual(before);
      expect(await arranged.row()).toMatchObject({ voidReason: "recorded in error" });
      expect((await arranged.row())?.voidedAt).not.toBeNull();

      await expect(arranged.void("again")).rejects.toMatchObject({
        code: "CONFLICT",
        messageKey: "correction.alreadyVoided",
      });
      expect(await db.ledgerEntry.count({ where: arranged.where })).toBe(lines.length);
    },
  );

  it.each(everyKind)("a %s once voided cannot be corrected", async (_kind, arrange) => {
    const arranged = await arrange();
    await arranged.void("recorded in error");
    const lines = await db.ledgerEntry.count();
    const events = await db.auditEvent.count();

    await expect(arranged.correct("the figure was wrong")).rejects.toMatchObject({
      code: "CONFLICT",
      messageKey: "correction.alreadyVoided",
    });
    expect(await db.ledgerEntry.count()).toBe(lines);
    expect(await db.auditEvent.count()).toBe(events);
  });

  it.each(everyKind)(
    "a %s corrected and voided at once: one lands, the other is refused, and it is cancelled once",
    async (_kind, arrange) => {
      const arranged = await arrange();
      const outcomes = await Promise.allSettled([
        arranged.void("recorded in error"),
        arranged.correct("the figure was wrong"),
      ]);

      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      const [refused] = outcomes.filter((outcome) => outcome.status === "rejected");
      expect(refused?.reason).toMatchObject({ messageKey: "correction.alreadyVoided" });
      const lines = await db.ledgerEntry.findMany({ where: arranged.where });
      expect(lines.filter((line) => line.kind === "REVERSAL")).toHaveLength(
        lines.filter((line) => line.kind !== "REVERSAL").length,
      );
      expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(0);
      expect((await arranged.row())?.voidedAt).not.toBeNull();
    },
  );

  it.each([
    ["revenue", () => voidRevenue(mutationId(), "x", manager), "ledgerKind.REVENUE"],
    ["expense", () => voidExpense(mutationId(), "x", manager), "expense.one"],
    ["contribution", () => voidContribution(mutationId(), "x", manager), "contribution.one"],
    ["repayment", () => voidRepayment(mutationId(), "x", manager), "debt.repayment"],
    ["debt", () => voidDebt(mutationId(), "x", manager), "debt.one"],
    ["sale", () => voidMotorcycleSale(mutationId(), "x", manager), "sale.one"],
    ["payout", () => voidPayout(mutationId(), "x", manager), "payout.one"],
    ["movement", () => voidLedgerGroup(mutationId(), "x", manager), "cashbook.movement"],
  ])("names a %s that does not exist", async (_kind, attempt, what) => {
    await expect(attempt()).rejects.toMatchObject({ code: "NOT_FOUND", params: { what } });
  });
});

describe("voiding an expense", () => {
  it("offsets the entry instead of deleting it", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 4_000,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );

    expect((await accountBalances()).cash).toBe(-4_000);

    await voidExpense(expense.id, "wrong amount", manager);

    const voided = await db.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(voided.voidedAt).not.toBeNull();
    expect(voided.voidReason).toBe("wrong amount");
    expect(voided.voidedById).toBe(managerId);
    expect((await accountBalances()).cash).toBe(0);
    // Both entries survive: the original and its opposite.
    expect(await db.ledgerEntry.count({ where: { expenseId: expense.id } })).toBe(2);
  });

  it("refuses a second void", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 4_000,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );
    await voidExpense(expense.id, "wrong amount", manager);

    await expect(voidExpense(expense.id, "again", manager)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(await db.ledgerEntry.count({ where: { expenseId: expense.id } })).toBe(2);
  });
});

describe("voiding a contribution", () => {
  it("takes the capital back out of the cash box", async () => {
    const partner = await createPartner();
    const { contribution } = await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 500_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      manager,
    );

    expect((await accountBalances()).cash).toBe(500_000);

    await voidContribution(contribution.id, "transfer never arrived", manager);

    expect((await accountBalances()).cash).toBe(0);
    const row = await db.contribution.findUniqueOrThrow({ where: { id: contribution.id } });
    expect(row.voidedAt).not.toBeNull();
  });

  it("lets a partner cancel their own and no one else's", async () => {
    const [partner, other] = [
      await createPartner("one@test.local"),
      await createPartner("two@test.local"),
    ];
    const { contribution } = await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 500_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      manager,
    );

    await expect(
      voidContribution(contribution.id, "not mine", {
        id: other.id,
        role: "PARTNER",
        fleetId: LEGACY_FLEET_ID,
      }),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    await voidContribution(contribution.id, "sent twice", {
      id: partner.id,
      role: "PARTNER",
      fleetId: LEGACY_FLEET_ID,
    });
    expect((await accountBalances()).cash).toBe(0);
  });
});

describe("correcting a contribution", () => {
  it("keeps the foreign transfer the correction carries", async () => {
    const partner = await createPartner();
    const { contribution } = await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 500_000,
        foreignAmount: 76_225,
        foreignFees: 300,
        reference: null,
        purpose: null,
      },
      manager,
    );

    // The correction form sends the transfer back with the corrected figure;
    // the successor must hold it, or the correction silently drops it.
    const { contribution: corrected } = await correctContribution(
      contribution.id,
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 550_000,
        foreignAmount: 76_225,
        foreignFees: 300,
        reference: null,
        purpose: null,
      },
      "typed the wrong franc figure",
      manager,
    );

    expect(corrected.id).not.toBe(contribution.id);
    expect(
      await db.contributionTransfer.findUnique({ where: { contributionId: corrected.id } }),
    ).toMatchObject({ amount: 76_225, fees: 300 });
    expect((await accountBalances()).cash).toBe(550_000);
  });
});

describe("voiding a repayment", () => {
  it("puts the amount back on the debt", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Supplier",
        driverId: null,
        initialAmount: 300_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
      },
      manager,
    );
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 400_000,
        reason: "float",
      },
      manager,
    );

    const { debt: afterRepayment } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 100_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    expect(afterRepayment.outstanding).toBe(200_000);
    expect((await accountBalances()).cash).toBe(300_000);

    const repaymentId = afterRepayment.repayments[0]!.id;
    await voidRepayment(repaymentId, "paid the wrong supplier", manager);

    const restored = await getDebt(debt.id);
    expect(restored.outstanding).toBe(300_000);
    expect(restored.repayments).toHaveLength(0);
    expect((await accountBalances()).cash).toBe(400_000);
  });

  it("refuses a second void", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Supplier",
        driverId: null,
        initialAmount: 300_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
      },
      manager,
    );
    const { debt: afterRepayment } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 100_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    const repaymentId = afterRepayment.repayments[0]!.id;

    await voidRepayment(repaymentId, "wrong", manager);
    await expect(voidRepayment(repaymentId, "wrong again", manager)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });
});

describe("a settled debt", () => {
  it("carries the day its last repayment landed", async () => {
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Supplier",
        driverId: null,
        initialAmount: 100_000,
        contractedOn: DAY,
        dueOn: null,
        description: null,
      },
      manager,
    );
    expect(debt.settledOn).toBeNull();

    const { debt: settled } = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: toBusinessDay("2026-09-09"),
        amount: 100_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    expect(settled.isSettled).toBe(true);
    expect(settled.settledOn).toBe("2026-09-09");
  });
});

describe("a manual adjustment", () => {
  it("refuses to move nothing", async () => {
    await expect(
      recordAdjustment(
        {
          clientMutationId: mutationId(),
          date: DAY,
          account: "CASH",
          direction: "IN",
          amount: 0,
          reason: "nothing",
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("replays the same mutation without writing twice", async () => {
    const clientMutationId = mutationId();
    const first = await recordAdjustment(
      {
        clientMutationId,
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 1_000,
        reason: "float",
      },
      manager,
    );
    const second = await recordAdjustment(
      {
        clientMutationId,
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 1_000,
        reason: "float",
      },
      manager,
    );

    expect(first.alreadyRecorded).toBe(false);
    expect(second.alreadyRecorded).toBe(true);
    expect(await db.ledgerEntry.count({ where: { groupId: clientMutationId } })).toBe(1);
  });
});

describe("voiding a transfer or adjustment", () => {
  it("reverses both transfer legs and restores the balances", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 50_000,
        reason: "float",
      },
      manager,
    );

    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 12_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "wrong top-up",
      },
      manager,
    );
    expect((await accountBalances()).cash).toBe(38_000);
    expect((await accountBalances()).maintenanceFund).toBe(12_000);

    await voidLedgerGroup(groupId, "moved the wrong way", manager);

    expect((await accountBalances()).cash).toBe(50_000);
    expect((await accountBalances()).maintenanceFund).toBe(0);
    // Originals stay. Reversals link by reversesId and keep the group, so the
    // voided movement still reads as one — and they carry who voided it.
    expect(await db.ledgerEntry.count({ where: { groupId, kind: "TRANSFER" } })).toBe(2);
    const reversals = await db.ledgerEntry.findMany({ where: { groupId, kind: "REVERSAL" } });
    expect(reversals).toHaveLength(2);
    expect(reversals.every((leg) => leg.createdById === managerId)).toBe(true);
    expect(reversals.every((leg) => leg.note === "moved the wrong way")).toBe(true);

    await expect(voidLedgerGroup(groupId, "again", manager)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("voids an adjustment the same way", async () => {
    const groupId = mutationId();
    await recordAdjustment(
      {
        clientMutationId: groupId,
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 8_000,
        reason: "miscounted float",
      },
      manager,
    );
    expect((await accountBalances()).cash).toBe(8_000);

    await voidLedgerGroup(groupId, "count was already right", manager);
    expect((await accountBalances()).cash).toBe(0);
  });

  it("reads a voided transfer as its legs, and the lines that reversed them", async () => {
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 12_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "wrong top-up",
      },
      manager,
    );
    const voider = await createManager("second.manager@test.local");
    await voidLedgerGroup(groupId, "moved the wrong way", voider);

    // Four lines under one group id: a page adding them up reads +X −X −X +X.
    // What tells them apart is `reversesId`, and only the reversals carry the
    // reason and the person who voided.
    const lines = await getLedgerGroup(groupId);
    const legs = lines.filter((line) => line.reversesId === null);
    const reversals = lines.filter((line) => line.reversesId !== null);
    expect(legs.map((leg) => leg.amount).sort()).toEqual([-12_000, 12_000]);
    expect(legs.every((leg) => leg.reversedBy !== null)).toBe(true);
    expect(legs.every((leg) => leg.createdBy?.id === managerId)).toBe(true);
    expect(legs.every((leg) => leg.note === "wrong top-up")).toBe(true);
    expect(reversals).toHaveLength(2);
    expect(reversals.every((line) => line.createdBy?.id === voider.id)).toBe(true);
    expect(reversals.every((line) => line.note === "moved the wrong way")).toBe(true);
    // Oldest first: the legs lead, so the page's heading is the movement's own.
    expect(lines[0]?.reversesId).toBeNull();
  });
});

describe("a correction replaces only the record it names", () => {
  it("refuses a repayment correction that names another debt", async () => {
    const driver = await createDriver("Meitner");
    const loan = (amount: number) =>
      createDebt(
        {
          type: "DRIVER_LOAN",
          driverId: driver.id,
          initialAmount: amount,
          contractedOn: DAY,
          account: "CASH",
          clientMutationId: mutationId(),
        },
        manager,
      );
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
    const { debt: first } = await loan(10_000);
    const { debt: second } = await loan(10_000);
    const id = mutationId();
    await recordRepayment(
      { clientMutationId: id, debtId: first.id, date: DAY, amount: 5_000, account: "CASH" },
      manager,
    );
    const repayment = await db.repayment.findUniqueOrThrow({ where: { clientMutationId: id } });

    await expect(
      correctRepayment(
        repayment.id,
        {
          clientMutationId: mutationId(),
          debtId: second.id,
          date: DAY,
          amount: 5_000,
          account: "CASH",
        },
        "wrong debt",
        manager,
      ),
    ).rejects.toBeInstanceOf(AppError);
    expect(
      (await db.repayment.findUniqueOrThrow({ where: { id: repayment.id } })).voidedAt,
    ).toBeNull();
  });

  it("refuses a sale correction that names another motorcycle", async () => {
    const sold = async (number: number) => {
      const motorcycle = await createMotorcycle({ number, purchasePrice: 500_000 });
      await db.motorcycle.update({
        where: { id: motorcycle.id },
        data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
      });
      return motorcycle;
    };
    const first = await sold(3);
    const second = await sold(4);
    const { sale } = await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: first.id,
        date: DAY,
        amount: 300_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    await expect(
      correctMotorcycleSale(
        sale.id,
        {
          clientMutationId: mutationId(),
          motorcycleId: second.id,
          date: DAY,
          amount: 300_000,
          account: "CASH",
          note: null,
        },
        "wrong motorcycle",
        manager,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "sale.one" } });
    expect((await db.motorcycleSale.findUniqueOrThrow({ where: { id: sale.id } })).voidedAt).toBe(
      null,
    );
  });
});
