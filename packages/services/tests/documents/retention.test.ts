import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import type { RevenueWithRetentionInput } from "@mtm/domain/validation";
import { getDebt } from "../../src/documents/debt-balances";
import { dayStatus } from "../../src/documents/day-status";
import { createDebt } from "../../src/documents/debts";
import { correctRepayment, recordRepayment, voidRepayment } from "../../src/documents/repayments";
import {
  recordRevenueWithRetention,
  repaymentCollectedWith,
  retentionMutationId,
  takingsCollectedFrom,
} from "../../src/documents/retention";
import { correctRevenue, voidRevenue } from "../../src/documents/revenues";
import { closePeriod } from "../../src/ledger/closing";
import { recordAdjustment } from "../../src/ledger/movements";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createRider,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * Takings that collect an advance: the revenue and the repayment written by
 * one operation, each its own record, or neither.
 */

const OPENED = toBusinessDay("2026-09-01");
const DAY = toBusinessDay("2026-09-07");
const TARGET = OPERATION.defaultDailyTarget;

let manager: Actor;
let motorcycleId: string;
let riderId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  motorcycleId = (await createMotorcycle()).id;
  riderId = (await createRider(motorcycleId, "Curie")).id;
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: toBusinessDay("2026-08-31"),
      account: "CASH",
      direction: "IN",
      amount: 500_000,
      reason: "float",
    },
    manager,
  );
});

async function advance(amount = 10_000, driverId = riderId) {
  const { debt } = await createDebt(
    {
      type: "DRIVER_LOAN",
      driverId,
      initialAmount: amount,
      contractedOn: OPENED,
      account: "CASH",
      clientMutationId: mutationId(),
    },
    manager,
  );
  return debt.id;
}

/** A full day's takings and `retained` more, collected on `debtId`. */
function operation(
  debtId: string,
  retained: number,
  overrides: Partial<RevenueWithRetentionInput> = {},
): RevenueWithRetentionInput {
  return {
    clientMutationId: mutationId(),
    motorcycleId,
    date: DAY,
    amount: TARGET,
    type: "FULL_DAY",
    reason: null,
    note: null,
    retention: { debtId, amount: retained, account: "CASH" as const },
    ...overrides,
  };
}

const counts = async () => ({
  revenues: await db.revenue.count(),
  repayments: await db.repayment.count(),
  lines: await db.ledgerEntry.count(),
});

describe("takings with a retention", () => {
  it("writes the takings and the repayment, each its own record, in one operation", async () => {
    const debtId = await advance(10_000);
    const input = operation(debtId, 2_000);

    const { revenue, alreadyRecorded } = await recordRevenueWithRetention(input, manager);

    expect(alreadyRecorded).toBe(false);
    expect(revenue).toMatchObject({ amount: TARGET, type: "FULL_DAY", driver: { id: riderId } });
    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: retentionMutationId(input.clientMutationId) },
    });
    expect(repayment).toMatchObject({ debtId, amount: 2_000, account: "CASH", voidedAt: null });
    expect((await getDebt(debtId)).outstanding).toBe(8_000);
    // Each posts its own lines: the takings split between the accounts, the
    // repayment into the cash box.
    expect(await db.ledgerEntry.count({ where: { revenueId: revenue.id } })).toBeGreaterThan(0);
    expect(
      await db.ledgerEntry.findMany({
        where: { repaymentId: repayment.id },
        select: { account: true, amount: true },
      }),
    ).toEqual([{ account: "CASH", amount: 2_000 }]);
  });

  it("pays the retention into the maintenance fund when asked", async () => {
    const debtId = await advance(10_000);
    const input = operation(debtId, 2_000, {
      retention: { debtId, amount: 2_000, account: "MAINTENANCE_FUND" as const },
    });

    await recordRevenueWithRetention(input, manager);

    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: retentionMutationId(input.clientMutationId) },
    });
    expect(repayment).toMatchObject({
      debtId,
      amount: 2_000,
      account: "MAINTENANCE_FUND",
      voidedAt: null,
    });
    expect(
      await db.ledgerEntry.findMany({
        where: { repaymentId: repayment.id },
        select: { account: true, amount: true },
      }),
    ).toEqual([{ account: "MAINTENANCE_FUND", amount: 2_000 }]);
    expect((await dayStatus(DAY))[0]?.retention).toEqual({
      debtId,
      amount: 2_000,
      account: "MAINTENANCE_FUND",
    });
  });

  it("reads back beside the day, until the repayment is voided", async () => {
    const debtId = await advance(10_000);
    const input = operation(debtId, 2_000);
    const { revenue } = await recordRevenueWithRetention(input, manager);

    const [row] = await dayStatus(DAY);
    expect(row?.retention).toEqual({ debtId, amount: 2_000, account: "CASH" });

    // The takings corrected since still show the repayment that came with them.
    await correctRevenue(
      revenue.id,
      {
        ...input,
        clientMutationId: mutationId(),
        amount: TARGET - 500,
        type: "PARTIAL",
        reason: "RAIN",
      },
      "recounted",
      manager,
    );
    expect((await dayStatus(DAY))[0]?.retention).toEqual({
      debtId,
      amount: 2_000,
      account: "CASH",
    });

    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: retentionMutationId(input.clientMutationId) },
    });
    await voidRepayment(repayment.id, "typed on the wrong day", manager);
    expect((await dayStatus(DAY))[0]?.retention).toBeNull();
  });
});

describe("an advance paid back on its own that day", () => {
  /** A collection recorded from the advance's own page; answers the repayment's id. */
  async function collect(debtId: string, amount: number, date = DAY): Promise<string> {
    const clientMutationId = mutationId();
    await recordRepayment(
      { clientMutationId, debtId, date, amount, account: "MAINTENANCE_FUND", note: null },
      manager,
    );
    return (await db.repayment.findUniqueOrThrow({ where: { clientMutationId } })).id;
  }

  it("reads beside the rider's day, apart from what came with the takings", async () => {
    const debtId = await advance(10_000);
    expect((await dayStatus(DAY))[0]).toMatchObject({ retention: null, repaidApart: 0 });

    // Collected before any takings are recorded: the day already says so.
    await collect(debtId, 1_000);
    expect((await dayStatus(DAY))[0]).toMatchObject({
      revenue: null,
      retention: null,
      repaidApart: 1_000,
    });

    // The takings carve 2 000 more out of the money handed over, and a second
    // collection follows: the retention stays the retention, the rest adds up.
    await recordRevenueWithRetention(operation(debtId, 2_000), manager);
    const second = await collect(debtId, 500);
    expect((await dayStatus(DAY))[0]).toMatchObject({
      retention: { debtId, amount: 2_000, account: "CASH" },
      repaidApart: 1_500,
    });

    await voidRepayment(second, "counted twice", manager);
    expect((await dayStatus(DAY))[0]?.repaidApart).toBe(1_000);
  });

  it("counts the day it is dated, the driver who owes it, and nobody else's debt", async () => {
    const debtId = await advance(10_000);
    await collect(debtId, 1_000, toBusinessDay("2026-09-06"));

    // Another driver's advance, on another motorcycle, the same day.
    const other = await createMotorcycle({ number: 2 });
    const colleague = await createRider(other.id, "Meitner");
    await collect(await advance(5_000, colleague.id), 700);

    // A supplier's debt paid that day is nobody's advance.
    const { debt: supplier } = await createDebt(
      {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 20_000,
        contractedOn: OPENED,
        clientMutationId: mutationId(),
      },
      manager,
    );
    await collect(supplier.id, 4_000);

    const rows = await dayStatus(DAY);
    expect(rows.map((row) => [row.motorcycle.number, row.repaidApart])).toEqual([
      [1, 0],
      [2, 700],
    ]);
    expect((await dayStatus(toBusinessDay("2026-09-06")))[0]?.repaidApart).toBe(1_000);
  });
});

describe("each record names the other", () => {
  it("follows both lineages through corrections, and names nothing once either is voided", async () => {
    const debtId = await advance(10_000);
    const input = operation(debtId, 2_000);
    const { revenue } = await recordRevenueWithRetention(input, manager);
    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: retentionMutationId(input.clientMutationId) },
    });

    expect(await repaymentCollectedWith(revenue)).toMatchObject({
      id: repayment.id,
      amount: 2_000,
      debt: { id: debtId, type: "DRIVER_LOAN", driver: { id: riderId } },
    });
    expect(await takingsCollectedFrom(repayment)).toMatchObject({
      id: revenue.id,
      amount: TARGET,
      motorcycle: { id: motorcycleId },
    });

    // Both corrected: each names the other's live record.
    const { revenue: corrected } = await correctRevenue(
      revenue.id,
      {
        ...input,
        clientMutationId: mutationId(),
        amount: TARGET - 500,
        type: "PARTIAL",
        reason: "RAIN",
      },
      "recounted",
      manager,
    );
    await correctRepayment(
      repayment.id,
      {
        clientMutationId: mutationId(),
        debtId,
        date: DAY,
        amount: 1_500,
        account: "CASH",
        note: null,
      },
      "recounted",
      manager,
    );
    const recounted = await db.repayment.findFirstOrThrow({
      where: { lineageId: repayment.lineageId, voidedAt: null },
    });
    expect(await repaymentCollectedWith(corrected)).toMatchObject({
      id: recounted.id,
      amount: 1_500,
    });
    expect(await takingsCollectedFrom(recounted)).toMatchObject({ id: corrected.id });
    // An older record of either lineage leads to the same live pair.
    expect(await takingsCollectedFrom(repayment)).toMatchObject({ id: corrected.id });

    await voidRevenue(corrected.id, "typed on the wrong day", manager);
    expect(await takingsCollectedFrom(recounted)).toBeNull();
  });

  it("names no takings for a repayment collected on its own", async () => {
    const debtId = await advance(10_000);
    await recordRevenueWithRetention(operation(debtId, 2_000), manager);
    const collected = mutationId();
    await recordRepayment(
      {
        clientMutationId: collected,
        debtId,
        date: DAY,
        amount: 1_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    const repayment = await db.repayment.findUniqueOrThrow({
      where: { clientMutationId: collected },
    });
    expect(await takingsCollectedFrom(repayment)).toBeNull();
  });
});

describe("one operation or neither", () => {
  it("writes no takings when the repayment is refused, and says it of the retention", async () => {
    const debtId = await advance(1_500);
    const before = await counts();

    await expect(
      recordRevenueWithRetention(operation(debtId, 2_000), manager),
    ).rejects.toMatchObject({
      messageKey: "retention.exceedsOutstanding",
      params: { outstanding: 1_500 },
    });
    expect(await counts()).toEqual(before);
  });

  it("writes no repayment when the takings are refused", async () => {
    const debtId = await advance(10_000);
    await recordRevenueWithRetention(operation(debtId, 1_000), manager);
    const before = await counts();

    // The same day again: a second entry, not a replay.
    await expect(
      recordRevenueWithRetention(operation(debtId, 1_000), manager),
    ).rejects.toMatchObject({ messageKey: "validation.revenueAlreadyRecorded" });
    expect(await counts()).toEqual(before);
    expect((await getDebt(debtId)).outstanding).toBe(9_000);
  });

  it("refuses an advance that is not the day's rider's own", async () => {
    const other = await createDriver("Lovelace");
    const before = await counts();

    await expect(
      recordRevenueWithRetention(operation(await advance(10_000, other.id), 1_000), manager),
    ).rejects.toMatchObject({ messageKey: "retention.notTheDriversAdvance" });
    const supplier = await createDebt(
      {
        type: "SUPPLIER",
        counterparty: "Garage",
        initialAmount: 10_000,
        contractedOn: OPENED,
        clientMutationId: mutationId(),
      },
      manager,
    );
    await expect(
      recordRevenueWithRetention(operation(supplier.debt.id, 1_000), manager),
    ).rejects.toMatchObject({ messageKey: "retention.notTheDriversAdvance" });
    expect(await counts()).toMatchObject({
      revenues: before.revenues,
      repayments: before.repayments,
    });
  });

  it("refuses an advance written off, and one opened after the day", async () => {
    const debtId = await advance(10_000);
    await db.debt.update({
      where: { id: debtId },
      data: {
        writtenOffAt: new Date(),
        writtenOffById: manager.id,
        writeOffReason: "left the fleet",
      },
    });
    await expect(
      recordRevenueWithRetention(operation(debtId, 1_000), manager),
    ).rejects.toMatchObject({ messageKey: "retention.advanceClosed" });

    const later = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: riderId,
        initialAmount: 10_000,
        contractedOn: toBusinessDay("2026-09-10"),
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    await expect(
      recordRevenueWithRetention(operation(later.debt.id, 1_000), manager),
    ).rejects.toMatchObject({
      messageKey: "retention.beforeAdvance",
      params: { day: "2026-09-10" },
    });
    expect(await db.revenue.count()).toBe(0);
  });
});

describe("a replay", () => {
  it("answers as itself, and refuses the same id spent on other figures", async () => {
    const debtId = await advance(10_000);
    const input = operation(debtId, 2_000);
    await recordRevenueWithRetention(input, manager);
    const before = await counts();

    await expect(recordRevenueWithRetention(input, manager)).resolves.toMatchObject({
      alreadyRecorded: true,
    });
    for (const changed of [
      { ...input, retention: { debtId, amount: 2_500, account: "CASH" as const } },
      // The same figures sent to the other account are another operation too.
      { ...input, retention: { debtId, amount: 2_000, account: "MAINTENANCE_FUND" as const } },
      { ...input, amount: TARGET - 500, type: "PARTIAL" as const, reason: "RAIN" as const },
    ]) {
      await expect(recordRevenueWithRetention(changed, manager)).rejects.toMatchObject({
        messageKey: "sync.mutationReused",
      });
    }
    expect(await counts()).toEqual(before);
  });

  it("racing its twin is written once, and nobody is told it was refused", async () => {
    const debtId = await advance(2_000);
    // Everything still owed: the twin behind the lock finds nothing left.
    const input = operation(debtId, 2_000);

    const results = await Promise.allSettled([
      recordRevenueWithRetention(input, manager),
      recordRevenueWithRetention(input, manager),
      recordRevenueWithRetention(input, manager),
    ]);

    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    expect(await db.revenue.count()).toBe(1);
    expect(await db.repayment.count()).toBe(1);
    expect((await getDebt(debtId)).outstanding).toBe(0);
  });
});

describe("beside a plain collection of the same advance", () => {
  it("never collects more than is owed, and a retention that loses writes no takings", async () => {
    const debtId = await advance(5_000);

    const [retained, collected] = await Promise.allSettled([
      recordRevenueWithRetention(operation(debtId, 4_000), manager),
      recordRepayment(
        {
          clientMutationId: mutationId(),
          debtId,
          date: DAY,
          amount: 4_000,
          account: "CASH",
          note: null,
        },
        manager,
      ),
    ]);

    // Behind the debt's lock, whichever came second found 1 000 owing.
    expect([retained.status, collected.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect((await getDebt(debtId)).outstanding).toBe(1_000);
    expect(await db.revenue.count()).toBe(retained.status === "fulfilled" ? 1 : 0);
    if (retained.status === "rejected") {
      expect(retained.reason).toMatchObject({ messageKey: "retention.exceedsOutstanding" });
    }
  });

  it("holds the advance before it posts, so a closing never waits on it", async () => {
    // The lock order (`retention.ts`): the motorcycle, the debt, then the
    // closing's shared lock. Posted first, the takings would hold that lock
    // while waiting for the debt; a closing queued for it, and a collection
    // holding the debt queued behind the closing, would wait on each other.
    // Here a collection holds the debt: the retention waits for it, and the
    // closing must not wait for the retention.
    const debtId = await advance(3_000);
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let holding = () => {};
    const held = new Promise<void>((resolve) => (holding = resolve));
    const collection = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM debts WHERE id = ${debtId}::uuid FOR NO KEY UPDATE`;
        holding();
        await released;
      },
      { timeout: 20_000 },
    );
    await held;

    const retained = recordRevenueWithRetention(operation(debtId, 1_000), manager);
    await waitingOnALock();
    const closing = await Promise.race([
      closePeriod(toBusinessDay("2026-09-06"), manager).then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("waited"), 3_000)),
    ]);
    release();
    await collection;

    expect(closing).toBe("closed");
    await expect(retained).resolves.toMatchObject({ alreadyRecorded: false });
    expect((await getDebt(debtId)).outstanding).toBe(2_000);
  });
});

/** Until some transaction waits on a row lock: the retention has reached the debt. */
async function waitingOnALock(): Promise<void> {
  await vi.waitFor(
    async () => {
      const [row] = await db.$queryRaw<{ waiting: bigint }[]>`
        SELECT count(*) AS waiting FROM pg_locks WHERE NOT granted
      `;
      expect(row?.waiting, "nothing came to wait on the debt").toBeGreaterThan(0n);
    },
    { timeout: 5_000, interval: 25 },
  );
}
