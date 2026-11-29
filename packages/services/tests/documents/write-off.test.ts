import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay as day } from "@mtm/domain";
import { revertChange, eventAsksForPasswordToRevert } from "../../src/audit/revert";
import {
  debtHistory,
  getDebt,
  listOutstandingDebts,
  openAdvancesByDriver,
  outstandingTotals,
} from "../../src/documents/debt-balances";
import { writeOffAdvance } from "../../src/documents/advances";
import { correctDebt, createDebt, voidDebt } from "../../src/documents/debts";
import { recordRepayment, voidRepayment } from "../../src/documents/repayments";
import { recordAdjustment } from "../../src/ledger/movements";
import { capitalReport } from "../../src/reporting/capital";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createDriver,
  createManager,
  db,
  mutationId,
  resetDatabase,
  trailOf,
  writtenDebt,
} from "../support/helpers";

/**
 * An advance the driver will not bring back is written off: it stops being a
 * receivable, no cash moves, and the trail says who and why.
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

async function advance(driverId: string, amount = 30_000, contractedOn = DAY) {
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

async function collect(debtId: string, amount: number) {
  const { debt } = await recordRepayment(
    { clientMutationId: mutationId(), debtId, date: DAY, amount, account: "CASH" },
    manager,
  );
  return debt;
}

describe("writing an advance off", () => {
  it("leaves nothing owed and no receivable, and moves no cash", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    await collect(loan.id, 10_000);
    const lines = await db.ledgerEntry.count();
    const before = await capitalReport(TODAY);

    const written = await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);

    expect(written).toMatchObject({
      outstanding: 0,
      writtenOff: 20_000,
      isSettled: false,
      writeOffReason: "left for good",
      writtenOffBy: { id: manager.id },
    });
    expect(written.writtenOffAt).toBeInstanceOf(Date);
    // No cash moves: the money left the box when the advance was granted.
    expect(await db.ledgerEntry.count()).toBe(lines);
    expect((await outstandingTotals()).advances).toBe(0);
    expect(await listOutstandingDebts()).toEqual([]);
    expect((await openAdvancesByDriver()).get(driver.id)).toBeUndefined();

    const after = await capitalReport(TODAY);
    expect(after.cashOnHand).toBe(before.cashOnHand);
    expect(after.outstandingAdvances).toBe(before.outstandingAdvances - 20_000);
    expect(after.netWorth).toBe(before.netWorth - 20_000);
  });

  it("is kept in the history, with who and why on the trail", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);

    const history = await debtHistory(10);
    expect(history.writtenOff.map((debt) => debt.id)).toEqual([loan.id]);
    expect(history.writtenOffCount).toBe(1);
    expect(history.settled).toEqual([]);

    const update = (await trailOf("Debt", loan.id)).find((event) => event.action === "UPDATE");
    expect(update).toMatchObject({ reason: "left for good", actor: { id: manager.id } });
    expect(update?.before).toEqual({
      writtenOffAt: null,
      writtenOffById: null,
      writeOffReason: null,
    });
    expect(update?.after).toMatchObject({
      writtenOffById: manager.id,
      writeOffReason: "left for good",
    });
  });

  it("still counts as owed at the end of a day before it was written off", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);

    expect((await outstandingTotals(day("2026-09-20"))).advances).toBe(30_000);
    expect((await outstandingTotals(TODAY)).advances).toBe(0);
  });

  it("writes nothing the second time", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);
    await writeOffAdvance({ id: loan.id, reason: "again" }, manager);

    const updates = (await trailOf("Debt", loan.id)).filter((event) => event.action === "UPDATE");
    expect(updates).toHaveLength(1);
    expect((await getDebt(loan.id)).writeOffReason).toBe("left for good");
  });

  it("refuses a supplier balance, an advance settled, and a voided one", async () => {
    const supplier = await writtenDebt();
    await expect(
      writeOffAdvance({ id: supplier.id, reason: "gone" }, manager),
    ).rejects.toMatchObject({ messageKey: "debt.writeOffAdvanceOnly" });

    const driver = await createDriver("Curie");
    const settled = await advance(driver.id, 10_000);
    await collect(settled.id, 10_000);
    await expect(
      writeOffAdvance({ id: settled.id, reason: "gone" }, manager),
    ).rejects.toMatchObject({ messageKey: "debt.nothingToWriteOff" });

    const voided = await advance(driver.id, 10_000);
    await voidDebt(voided.id, "typed twice", manager);
    await expect(writeOffAdvance({ id: voided.id, reason: "gone" }, manager)).rejects.toMatchObject(
      { messageKey: "correction.alreadyVoided" },
    );
  });
});

describe("a written-off advance", () => {
  it("takes no repayment and loses none, and is neither voided nor corrected", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    const repaid = await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: loan.id,
        date: DAY,
        amount: 5_000,
        account: "CASH",
      },
      manager,
    );
    await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);

    await expect(collect(loan.id, 1_000)).rejects.toMatchObject({ messageKey: "debt.writtenOff" });
    const repayment = repaid.debt.repayments[0]!;
    await expect(voidRepayment(repayment.id, "typed twice", manager)).rejects.toMatchObject({
      messageKey: "debt.writtenOff",
    });
    await expect(voidDebt(loan.id, "typed twice", manager)).rejects.toMatchObject({
      messageKey: "debt.hasLiveRepayments",
    });

    const bare = await advance(driver.id, 8_000);
    await writeOffAdvance({ id: bare.id, reason: "left for good" }, manager);
    await expect(voidDebt(bare.id, "typed twice", manager)).rejects.toMatchObject({
      messageKey: "debt.writtenOff",
    });
    await expect(
      correctDebt(
        bare.id,
        {
          type: "DRIVER_LOAN",
          driverId: driver.id,
          initialAmount: 9_000,
          contractedOn: DAY,
          account: "CASH",
          clientMutationId: mutationId(),
        },
        "amount mistyped",
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "debt.writtenOff" });
  });

  it("is owed again once the write-off is reverted, and written off again as it was", async () => {
    const driver = await createDriver("Curie");
    const loan = await advance(driver.id);
    const writtenOff = await writeOffAdvance({ id: loan.id, reason: "left for good" }, manager);
    const update = (await trailOf("Debt", loan.id)).find((event) => event.action === "UPDATE")!;

    await revertChange(update.id, "he came back", manager);
    const owed = await getDebt(loan.id);
    expect(owed).toMatchObject({ outstanding: 30_000, writtenOff: 0, writtenOffAt: null });
    expect((await outstandingTotals()).advances).toBe(30_000);
    await expect(collect(loan.id, 1_000)).resolves.toMatchObject({ outstanding: 29_000 });

    // Reverting the revert puts the write-off back, as it was recorded.
    const revert = (await trailOf("Debt", loan.id)).find((event) => event.action === "REVERT")!;
    // Both ways ask for the password again, as writing it off did.
    expect(await eventAsksForPasswordToRevert(update.id)).toBe(true);
    expect(await eventAsksForPasswordToRevert(revert.id)).toBe(true);
    await revertChange(revert.id, "he left again", manager);
    expect(await getDebt(loan.id)).toMatchObject({
      outstanding: 0,
      writtenOff: 29_000,
      writtenOffAt: writtenOff.writtenOffAt,
      writeOffReason: "left for good",
    });
  });
});

describe("an advance granted to a driver who has left", () => {
  it("is refused after the day they left, and recorded on or before it", async () => {
    const driver = await createDriver("Curie");
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: new Date("2026-09-10T00:00:00.000Z") },
    });

    await expect(advance(driver.id, 5_000, day("2026-09-11"))).rejects.toMatchObject({
      messageKey: "debt.driverLeft",
      params: { day: "2026-09-10" },
    });
    await expect(advance(driver.id, 5_000, day("2026-09-10"))).resolves.toMatchObject({
      outstanding: 5_000,
    });
  });
});
