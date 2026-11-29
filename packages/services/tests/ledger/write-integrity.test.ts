import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { recordContribution } from "../../src/documents/contributions";
import { debtHistory, getDebt, listOutstandingDebts } from "../../src/documents/debt-balances";
import { createDebt, updateDebtDetails, voidDebt } from "../../src/documents/debts";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { recordExpense, voidExpense } from "../../src/documents/expenses";

import { upsertDriver } from "../../src/fleet/drivers";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { accountBalances } from "../../src/ledger/balances";
import { recordAdjustment, recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import { recordPayout } from "../../src/documents/payouts";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { recordMotorcycleSale } from "../../src/documents/sales";
import {
  asOwner,
  createDriver,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  literal,
  mutationId,
  resetDatabase,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { expectRefusedBy } from "../support/catalogue";
import { clockAt, restoreClock, TODAY } from "../support/clock";

/**
 * What keeps a write from landing twice, landing wrong, or landing anonymously.
 *
 * A phone on a bad connection sends the same request more than once, sometimes
 * at the same moment, and sometimes after its owner changed a figure. Two
 * people correct the same mistake at once. These tests hold each of those to
 * one outcome, and prove the database refuses what the services should never
 * try.
 */

const DAY = toBusinessDay("2026-09-07");
const FUTURE = toBusinessDay("2099-01-01");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

const fuel = (overrides: Partial<Parameters<typeof recordExpense>[0]> = {}) => ({
  clientMutationId: mutationId(),
  date: DAY,
  category: "FUEL" as const,
  amount: 4_000,
  account: "CASH" as const,
  motorcycleId: null,
  description: "Fuel",
  supplier: null,
  ...overrides,
});

/** A motorcycle marked sold, gone from the fleet by DAY. */
async function soldMotorcycle(number: number) {
  const motorcycle = await createMotorcycle({ number });
  return db.motorcycle.update({
    where: { id: motorcycle.id },
    data: { status: "SOLD", leftServiceOn: businessDayToDate(toBusinessDay("2026-09-01")) },
  });
}

const supplierDebt = (overrides: Partial<Parameters<typeof createDebt>[0]> = {}) => ({
  clientMutationId: mutationId(),
  type: "SUPPLIER" as const,
  counterparty: "Garage Curie",
  initialAmount: 100_000,
  contractedOn: DAY,
  ...overrides,
});

describe("a replay is one write", () => {
  it("records one transfer when two replays race each other", async () => {
    const input = {
      clientMutationId: mutationId(),
      date: DAY,
      amount: 10_000,
      from: "CASH" as const,
      to: "MAINTENANCE_FUND" as const,
      label: "top-up",
    };
    const results = await Promise.all([
      recordTransfer(input, manager),
      recordTransfer(input, manager),
      recordTransfer(input, manager),
    ]);

    expect(results.filter((result) => !result.alreadyRecorded)).toHaveLength(1);
    expect(await db.ledgerEntry.count({ where: { kind: "TRANSFER" } })).toBe(2);
    expect((await accountBalances()).maintenanceFund).toBe(10_000);
  });

  it("records one adjustment when two replays race each other", async () => {
    const input = {
      clientMutationId: mutationId(),
      date: DAY,
      account: "CASH" as const,
      direction: "IN" as const,
      amount: 7_000,
      reason: "float",
    };
    await Promise.all([recordAdjustment(input, manager), recordAdjustment(input, manager)]);

    expect((await accountBalances()).cash).toBe(7_000);
  });

  it("opens one supplier balance however often it is submitted", async () => {
    const input = supplierDebt();
    const first = await createDebt(input, manager);
    const second = await createDebt(input, manager);

    expect(first.alreadyRecorded).toBe(false);
    expect(second.alreadyRecorded).toBe(true);
    expect(second.debt.id).toBe(first.debt.id);
    expect(await db.debt.count()).toBe(1);
  });
});

describe("one mutation id carries one set of figures", () => {
  it("refuses an expense replayed with a different amount", async () => {
    const input = fuel();
    await recordExpense(input, manager);

    await expect(recordExpense({ ...input, amount: 9_000 }, manager)).rejects.toMatchObject({
      code: "CONFLICT",
      messageKey: "sync.mutationReused",
    });
    expect((await accountBalances()).cash).toBe(-4_000);
  });

  it("still answers a replay whose note changed as the same takings", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    const input = {
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: 6_000,
      type: "FULL_DAY" as const,
      note: "first",
    };
    await recordRevenue(input, manager);
    const replay = await recordRevenue({ ...input, note: "typed again" }, manager);

    expect(replay.alreadyRecorded).toBe(true);
  });

  it("refuses a replay whose shortfall reason changed", async () => {
    // The pair with the case above: the note may differ on a retry, the reason
    // may not. It is the manager's judgement of a short day, and the
    // performance report reads it — a stand-down for maintenance moves the
    // adjusted target that rain does not.
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    const input = {
      clientMutationId: mutationId(),
      motorcycleId: motorcycle.id,
      date: DAY,
      amount: 3_000,
      type: "PARTIAL" as const,
      reason: "RAIN" as const,
    };
    await recordRevenue(input, manager);

    await expect(recordRevenue({ ...input, reason: "BREAKDOWN" }, manager)).rejects.toMatchObject({
      messageKey: "sync.mutationReused",
    });
  });

  it("refuses a transfer replayed in the other direction", async () => {
    const input = {
      clientMutationId: mutationId(),
      date: DAY,
      amount: 10_000,
      from: "CASH" as const,
      to: "MAINTENANCE_FUND" as const,
      label: "top-up",
    };
    await recordTransfer(input, manager);

    await expect(
      recordTransfer({ ...input, from: "MAINTENANCE_FUND", to: "CASH" }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });

  it("refuses a repayment and a debt replayed with other figures", async () => {
    const input = supplierDebt();
    const { debt } = await createDebt(input, manager);
    await expect(createDebt({ ...input, initialAmount: 1 }, manager)).rejects.toMatchObject({
      messageKey: "sync.mutationReused",
    });

    const repayment = {
      clientMutationId: mutationId(),
      debtId: debt.id,
      date: DAY,
      amount: 10_000,
      account: "CASH" as const,
      note: null,
    };
    await recordRepayment(repayment, manager);
    await expect(recordRepayment({ ...repayment, amount: 20_000 }, manager)).rejects.toMatchObject({
      messageKey: "sync.mutationReused",
    });
  });

  it("refuses a contribution replayed for another partner", async () => {
    const [one, two] = [
      await createPartner("one@test.local"),
      await createPartner("two@test.local"),
    ];
    const input = {
      clientMutationId: mutationId(),
      date: DAY,
      partnerId: one.id,
      amount: 500_000,
      foreignAmount: null,
      foreignFees: null,
      reference: null,
      purpose: null,
    };
    await recordContribution(input, manager);

    await expect(
      recordContribution({ ...input, partnerId: two.id }, manager),
    ).rejects.toMatchObject({ messageKey: "sync.mutationReused" });
  });
});

describe("nothing is dated ahead of the fleet's calendar", () => {
  it("refuses a future date on every dated writer", async () => {
    const motorcycle = await createMotorcycle();
    const sold = await soldMotorcycle(2);
    const partner = await createPartner();
    const { debt } = await createDebt(supplierDebt(), manager);

    const attempts = [
      recordExpense(fuel({ date: FUTURE }), manager),
      recordTransfer(
        {
          clientMutationId: mutationId(),
          date: FUTURE,
          amount: 1,
          from: "CASH",
          to: "MAINTENANCE_FUND",
          label: "x",
        },
        manager,
      ),
      recordAdjustment(
        {
          clientMutationId: mutationId(),
          date: FUTURE,
          account: "CASH",
          direction: "IN",
          amount: 1,
          reason: "x",
        },
        manager,
      ),
      createDebt(supplierDebt({ contractedOn: FUTURE }), manager),
      recordRepayment(
        {
          clientMutationId: mutationId(),
          debtId: debt.id,
          date: FUTURE,
          amount: 1,
          account: "CASH",
          note: null,
        },
        manager,
      ),
      recordContribution(
        {
          clientMutationId: mutationId(),
          date: FUTURE,
          partnerId: partner.id,
          amount: 1,
          foreignAmount: null,
          foreignFees: null,
          reference: null,
          purpose: null,
        },
        { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
      ),
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: FUTURE,
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
      recordMotorcycleSale(
        {
          clientMutationId: mutationId(),
          motorcycleId: sold.id,
          date: FUTURE,
          amount: 1,
          account: "CASH",
        },
        manager,
      ),
      recordPayout(
        {
          clientMutationId: mutationId(),
          partnerId: partner.id,
          date: FUTURE,
          amount: 1,
          account: "CASH",
        },
        manager,
      ),
    ];

    const outcomes = await Promise.allSettled(attempts);
    expect(outcomes).toHaveLength(9);
    for (const outcome of outcomes) {
      expect(outcome.status).toBe("rejected");
      if (outcome.status === "rejected") {
        expect(outcome.reason).toMatchObject({ messageKey: "validation.futureDate" });
      }
    }
    expect(await db.ledgerEntry.count()).toBe(0);
  });

  it("refuses a fleet date ahead of the calendar: bought, on the road, gone, riding", async () => {
    // The fleet records what has happened. A service date filled in ahead would
    // ask a motorcycle for takings before it could earn them; an assignment
    // starting tomorrow would name tomorrow's rider on today's screen.
    const today = TODAY;
    const tomorrow = addDays(today, 1);
    const motorcycle = await createMotorcycle({ number: 3 });
    const driver = await createDriver();
    const record = {
      number: 4,
      make: "Test",
      status: "ACTIVE" as const,
      acquiredOn: toBusinessDay("2026-01-01"),
      enteredServiceOn: toBusinessDay("2026-01-05"),
      leftServiceOn: null,
      purchasePrice: 1,
      dailyTarget: 6_000,
      maintenanceShare: 1_000,
    };
    const person = {
      name: "Rider",
      hasLicence: true,
      status: "ACTIVE" as const,
      joinedOn: toBusinessDay("2026-01-01"),
    };

    const attempts = [
      upsertMotorcycle(
        {
          ...record,
          acquiredOn: tomorrow,
          enteredServiceOn: null,
          reason: "future date",
        },
        manager,
        TODAY,
      ),
      upsertMotorcycle(
        { ...record, enteredServiceOn: tomorrow, reason: "future date" },
        manager,
        TODAY,
      ),
      upsertMotorcycle(
        {
          ...record,
          status: "SOLD",
          leftServiceOn: tomorrow,
          reason: "future date",
        },
        manager,
        TODAY,
      ),
      upsertDriver({ ...person, joinedOn: tomorrow }, manager, TODAY),
      upsertDriver({ ...person, status: "LEFT", leftOn: tomorrow }, manager, TODAY),
      putRide(
        { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: tomorrow },
        manager,
        TODAY,
      ),
      putRide(
        { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: today, endsOn: tomorrow },
        manager,
        TODAY,
      ),
    ];

    for (const outcome of await Promise.allSettled(attempts)) {
      expect(outcome).toMatchObject({
        status: "rejected",
        reason: { messageKey: "validation.futureDate" },
      });
    }
    expect(await db.motorcycle.count()).toBe(1);
    expect(await db.driver.count()).toBe(1);
    expect(await db.assignment.count()).toBe(0);
  });

  /**
   * The replay is answered before the date is judged, on every dated writer.
   *
   * Only provable when the replay arrives with its date ahead of the clock, so
   * each entry is accepted now and replayed with the clock put back two days:
   * the same request must still settle, while a fresh one for that day is
   * refused. Swap the two checks in any writer and its row here fails.
   */
  it.each([
    [
      "expense",
      async () => {
        const input = fuel();
        await recordExpense(input, manager);
        return {
          replay: async () => (await recordExpense(input, manager)).alreadyRecorded,
          fresh: () => recordExpense({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "transfer",
      async () => {
        const input = {
          clientMutationId: mutationId(),
          date: DAY,
          amount: 1_000,
          from: "CASH" as const,
          to: "MAINTENANCE_FUND" as const,
          label: "Top-up",
        };
        await recordTransfer(input, manager);
        return {
          replay: async () => (await recordTransfer(input, manager)).alreadyRecorded,
          fresh: () => recordTransfer({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "adjustment",
      async () => {
        const input = {
          clientMutationId: mutationId(),
          date: DAY,
          account: "CASH" as const,
          direction: "IN" as const,
          amount: 500,
          reason: "Counted the till",
        };
        await recordAdjustment(input, manager);
        return {
          replay: async () => (await recordAdjustment(input, manager)).alreadyRecorded,
          fresh: () => recordAdjustment({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "debt",
      async () => {
        const input = supplierDebt();
        await createDebt(input, manager);
        return {
          replay: async () => (await createDebt(input, manager)).alreadyRecorded,
          fresh: () => createDebt({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "repayment",
      async () => {
        const { debt } = await createDebt(
          supplierDebt({ contractedOn: toBusinessDay("2026-09-01") }),
          manager,
        );
        const input = {
          clientMutationId: mutationId(),
          debtId: debt.id,
          date: DAY,
          amount: 1_000,
          account: "CASH" as const,
          note: null,
        };
        await recordRepayment(input, manager);
        return {
          replay: async () => (await recordRepayment(input, manager)).alreadyRecorded,
          fresh: () => recordRepayment({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "contribution",
      async () => {
        const partner = await createPartner();
        const input = {
          clientMutationId: mutationId(),
          date: DAY,
          partnerId: partner.id,
          amount: 50_000,
        };
        await recordContribution(input, manager);
        return {
          replay: async () => (await recordContribution(input, manager)).alreadyRecorded,
          fresh: () => recordContribution({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "sale",
      async () => {
        const motorcycle = await soldMotorcycle(5);
        const input = {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: DAY,
          amount: 200_000,
          account: "CASH" as const,
        };
        await recordMotorcycleSale(input, manager);
        return {
          replay: async () => (await recordMotorcycleSale(input, manager)).alreadyRecorded,
          fresh: () => recordMotorcycleSale({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
    [
      "payout",
      async () => {
        const partner = await createPartner();
        const input = {
          clientMutationId: mutationId(),
          partnerId: partner.id,
          date: DAY,
          amount: 10_000,
          account: "CASH" as const,
        };
        await recordPayout(input, manager);
        return {
          replay: async () => (await recordPayout(input, manager)).alreadyRecorded,
          fresh: () => recordPayout({ ...input, clientMutationId: mutationId() }, manager),
        };
      },
    ],
  ])("still replays an accepted %s once its date is ahead of the clock", async (_kind, arrange) => {
    const { replay, fresh } = await arrange();

    clockAt(new Date(`${addDays(DAY, -2)}T12:00:00Z`));
    try {
      await expect(fresh()).rejects.toMatchObject({ messageKey: "validation.futureDate" });
      expect(await replay()).toBe(true);
    } finally {
      restoreClock();
    }
  });
});

describe("a correction never moves a balance already reported", () => {
  it("dates the reversal today and leaves the past balance where it was", async () => {
    const { expense } = await recordExpense(fuel(), manager);
    const before = await accountBalances(DAY);

    await voidExpense(expense.id, "wrong amount", manager);

    const today = TODAY;
    const reversal = await db.ledgerEntry.findFirstOrThrow({
      where: { expenseId: expense.id, kind: "REVERSAL" },
    });
    expect(reversal.date).toEqual(businessDayToDate(today));
    expect(reversal.createdById).toBe(managerId);
    expect(await accountBalances(DAY)).toEqual(before);
    expect((await accountBalances()).cash).toBe(0);
  });
});

describe("two corrections of one mistake", () => {
  it("voids an expense once when two voids race each other", async () => {
    const { expense } = await recordExpense(fuel(), manager);

    const outcomes = await Promise.allSettled([
      voidExpense(expense.id, "one", manager),
      voidExpense(expense.id, "two", manager),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const refused = outcomes.find((outcome) => outcome.status === "rejected");
    expect(refused?.status === "rejected" && refused.reason).toMatchObject({
      messageKey: "correction.alreadyVoided",
    });
    expect((await accountBalances()).cash).toBe(0);
  });

  it("voids a transfer once when two voids race each other", async () => {
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 5_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      manager,
    );

    const outcomes = await Promise.allSettled([
      voidLedgerGroup(groupId, "one", manager),
      voidLedgerGroup(groupId, "two", manager),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(await db.ledgerEntry.count({ where: { kind: "REVERSAL" } })).toBe(2);
  });

  it("never leaves a voided advance with a live collection", async () => {
    const driver = await createDriver();
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 100_000,
        reason: "x",
      },
      manager,
    );
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "DRIVER_LOAN",
        counterparty: "Advance",
        driverId: driver.id,
        initialAmount: 50_000,
        contractedOn: DAY,
        account: "CASH",
      },
      manager,
    );

    await Promise.allSettled([
      voidDebt(debt.id, "opened in error", manager),
      recordRepayment(
        {
          clientMutationId: mutationId(),
          debtId: debt.id,
          date: DAY,
          amount: 10_000,
          account: "CASH",
          note: null,
        },
        manager,
      ),
    ]);

    const after = await getDebt(debt.id);
    expect(Boolean(after.voidedAt) && after.repayments.length > 0).toBe(false);
  });
});

describe("takings belong to a motorcycle that was on the road", () => {
  it("refuses takings before the motorcycle entered service", async () => {
    const motorcycle = await createMotorcycle({
      number: 7,
      enteredServiceOn: toBusinessDay("2026-09-10"),
    });

    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: DAY,
          amount: 6_000,
          type: "FULL_DAY",
        },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.notInService", params: { number: 7 } });
  });

  it("freezes the target the day was judged against", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 5_000, maintenanceShare: 1_000 });
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 5_000,
        type: "FULL_DAY",
      },
      manager,
    );

    // Raised afterwards, from that very day: the row keeps what it was judged by.
    await db.motorcycleTerms.create({
      data: {
        motorcycleId: motorcycle.id,
        startsOn: businessDayToDate(DAY),
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
      },
    });

    const stored = await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } });
    expect(stored.target).toBe(5_000);
  });

  it("settles the type from the amount, whatever the device sent", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });

    // Sent as partial, but it met the target: a full day, and the fund is fed.
    const full = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 6_000,
        type: "PARTIAL",
      },
      manager,
    );
    expect(full.revenue.type).toBe("FULL_DAY");
    expect(full.revenue.maintenanceShare).toBe(1_000);

    // Sent as full, but short of the target: not a full day, and nothing is set aside.
    const short = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: toBusinessDay("2026-09-08"),
        amount: 4_000,
        type: "FULL_DAY",
        reason: "RAIN",
      },
      manager,
    );
    expect(short.revenue.type).toBe("PARTIAL");
    expect(short.revenue.maintenanceShare).toBe(0);
  });
});

describe("the database holds the rules on its own", () => {
  it("refuses a revenue whose type disagrees with its target", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      db.revenue.create({
        data: {
          date: businessDayToDate(DAY),
          motorcycleId: motorcycle.id,
          amount: 3_000,
          type: "FULL_DAY",
          target: 6_000,
          cashShare: 2_000,
          maintenanceShare: 1_000,
          clientMutationId: mutationId(),
        },
      }),
    ).rejects.toThrow(/full day/i);
  });

  it("refuses the target of a revenue changing afterwards", async () => {
    const motorcycle = await createMotorcycle();
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 6_000,
        type: "FULL_DAY",
      },
      manager,
    );
    await expect(
      db.revenue.update({ where: { id: revenue.id }, data: { target: 1 } }),
    ).rejects.toThrow(/money facts/i);
  });

  it("refuses a second leg of one movement on the same account", async () => {
    const groupId = mutationId();
    const leg = {
      account: "CASH" as const,
      amount: 1_000,
      date: businessDayToDate(DAY),
      kind: "ADJUSTMENT" as const,
      note: "x",
      groupId,
    };
    await db.ledgerEntry.create({ data: leg });
    await expectRefusedBy(
      db.ledgerEntry.create({ data: leg }),
      "ledger_entries_one_leg_per_group_account",
    );
  });

  it("refuses deleting a debt, or reviving one that was voided", async () => {
    const { debt } = await createDebt(supplierDebt(), manager);
    await expect(db.debt.delete({ where: { id: debt.id } })).rejects.toThrow(/permission denied/i);
    await expect(asOwner(`DELETE FROM debts WHERE id = ${literal(debt.id)}`)).rejects.toThrow(
      /cannot be deleted/i,
    );

    await voidDebt(debt.id, "opened twice", manager);
    await expect(
      db.debt.update({ where: { id: debt.id }, data: { voidedAt: null, voidedById: null } }),
    ).rejects.toThrow(/cannot be modified/i);
  });
});

describe("who did it", () => {
  it("writes the author on every line and every document", async () => {
    const partner = await createPartner();
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 100_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      { id: partner.id, role: "PARTNER", fleetId: LEGACY_FLEET_ID },
    );
    const { debt } = await createDebt(supplierDebt(), manager);
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: DAY,
        amount: 1_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 1_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "x",
      },
      manager,
    );

    expect(await db.ledgerEntry.count({ where: { createdById: null } })).toBe(0);
    expect((await db.contribution.findFirstOrThrow()).createdById).toBe(partner.id);
    expect((await db.debt.findFirstOrThrow()).createdById).toBe(managerId);
    expect((await db.repayment.findFirstOrThrow()).createdById).toBe(managerId);
  });

  it("audits a voided debt and corrected details", async () => {
    const { debt } = await createDebt(supplierDebt(), manager);
    await updateDebtDetails(
      {
        id: debt.id,
        dueOn: toBusinessDay("2026-10-01"),
        description: "balance",
        reason: "due date set",
      },
      manager,
    );
    await voidDebt(debt.id, "opened twice", manager);

    const { expense } = await recordExpense(fuel(), manager);
    await updateExpenseDetails(
      { id: expense.id, supplier: "Station", description: "Fuel, full tank", reason: "completed" },
      manager,
    );

    const debtEvents = await db.auditEvent.findMany({
      where: { entityId: debt.id },
      orderBy: { occurredAt: "asc" },
    });
    expect(debtEvents.map((event) => event.action)).toEqual(["CREATE", "UPDATE", "VOID"]);
    expect(debtEvents.every((event) => event.actorId === managerId)).toBe(true);

    const [expenseEvent] = await db.auditEvent.findMany({ where: { entityId: expense.id } });
    expect(expenseEvent).toMatchObject({
      action: "UPDATE",
      entityType: "Expense",
      before: { supplier: null, description: "Fuel" },
      after: { supplier: "Station", description: "Fuel, full tank" },
    });
  });
});

describe("a voided debt stays on the record", () => {
  it("lists voided debts and voided repayments apart from the live ones", async () => {
    const { debt } = await createDebt(supplierDebt(), manager);
    const { debt: repaid } = await recordRepayment(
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
    await voidRepayment(repaid.repayments[0]!.id, "wrong debt", manager);
    await voidDebt(debt.id, "opened twice", manager);

    expect(await listOutstandingDebts()).toHaveLength(0);
    const { settled, voided } = await debtHistory(10);
    expect(settled).toHaveLength(0);
    const [listed] = voided;
    expect(listed?.voidedAt).not.toBeNull();
    expect(listed?.isSettled).toBe(false);
    expect(listed?.repayments).toHaveLength(0);
    expect(listed?.repaymentTrail.filter((row) => row.voidedAt)).toHaveLength(1);
    expect(listed?.voidedBy?.id).toBe(managerId);
  });

  it("names what could not be found with a catalogue key", async () => {
    await expect(voidRevenue(mutationId(), "x", manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "ledgerKind.REVENUE" },
    });
  });
});
