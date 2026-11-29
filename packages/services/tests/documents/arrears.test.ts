import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { accountBalances } from "../../src/ledger/balances";
import { periodFigures, resultBreakdown } from "../../src/reporting/dashboard";
import { getDebt, writtenOffAdvances } from "../../src/documents/debt-balances";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment } from "../../src/documents/repayments";
import { correctRevenue, recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { writeOffAdvance } from "../../src/documents/advances";
import type { Actor } from "../../src/shared/actor";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
} from "../support/helpers";

/**
 * A short day can leave what the driver still owes. The takings are what was
 * handed over. The gap posts nothing until it is paid back, and paying it
 * back counts in the result.
 */

const DAY = toBusinessDay("2026-09-07");
const TARGET = OPERATION.defaultDailyTarget;
const GAP = 2_000;

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function ridden() {
  const motorcycle = await createMotorcycle();
  const driver = await createDriver();
  await db.assignment.create({
    data: {
      motorcycleId: motorcycle.id,
      driverId: driver.id,
      startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
    },
  });
  return { motorcycle, driver };
}

function short(motorcycleId: string, arrears?: number) {
  return {
    clientMutationId: mutationId(),
    motorcycleId,
    date: DAY,
    amount: TARGET - GAP,
    type: "PARTIAL" as const,
    reason: "RAIN" as const,
    note: null,
    ...(arrears === undefined ? {} : { arrears }),
  };
}

describe("a shortfall the driver owes", () => {
  it("opens a receivable and posts only the takings", async () => {
    const { motorcycle, driver } = await ridden();
    const before = await accountBalances();
    const { revenue } = await recordRevenue(short(motorcycle.id, GAP), manager);

    expect(revenue.arrearsDebt?.initialAmount).toBe(GAP);
    expect(revenue.driver?.id).toBe(driver.id);
    const after = await accountBalances();
    expect(after.total - before.total).toBe(TARGET - GAP);
    expect(await db.ledgerEntry.count({ where: { debtId: revenue.arrearsDebt!.id } })).toBe(0);

    const debt = await getDebt(revenue.arrearsDebt!.id);
    expect(debt).toMatchObject({
      type: "DRIVER_ARREARS",
      initialAmount: GAP,
      outstanding: GAP,
      driver: { id: driver.id },
    });
    expect(debt.revenue?.id).toBe(revenue.id);
  });

  it("is one write: a replay records nothing a second time", async () => {
    const { motorcycle } = await ridden();
    const input = short(motorcycle.id, GAP);
    const first = await recordRevenue(input, manager);
    const again = await recordRevenue(input, manager);
    expect(again.alreadyRecorded).toBe(true);
    expect(again.revenue.id).toBe(first.revenue.id);
    expect(await db.debt.count({ where: { type: "DRIVER_ARREARS" } })).toBe(1);
  });

  it("counts in the result on the day it is brought back, not before", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenue(short(motorcycle.id, GAP), manager);
    const open = await periodFigures(DAY, DAY);
    expect(open.collectedArrears).toBe(0);
    expect(open.result).toBe(open.revenue - open.expenses);

    const cash = (await accountBalances()).total;
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: revenue.arrearsDebt!.id,
        date: DAY,
        amount: GAP,
        account: "CASH",
      },
      manager,
    );
    expect((await accountBalances()).total - cash).toBe(GAP);
    const collected = await periodFigures(DAY, DAY);
    expect(collected.collectedArrears).toBe(GAP);
    expect(collected.result).toBe(open.result + GAP);
    expect((await resultBreakdown(DAY, DAY)).result).toBe(collected.result);
    expect((await resultBreakdown(DAY, DAY)).collectedArrears).toBe(GAP);
    expect((await resultBreakdown(DAY, DAY)).directMargin).toBe(collected.revenue);
  });

  it("writes a shortfall off without touching the result", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenue(short(motorcycle.id, GAP), manager);
    const before = await periodFigures(DAY, DAY);
    await writeOffAdvance({ id: revenue.arrearsDebt!.id, reason: "will not return" }, manager);
    expect(await writtenOffAdvances(DAY, DAY)).toBe(0);
    expect((await periodFigures(DAY, DAY)).result).toBe(before.result);
    expect((await getDebt(revenue.arrearsDebt!.id)).outstanding).toBe(0);
  });

  it("voids the receivable with the day, and refuses once it has been collected", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenue(short(motorcycle.id, GAP), manager);
    const debtId = revenue.arrearsDebt!.id;
    await voidRevenue(revenue.id, "typed on the wrong day", manager);
    expect((await db.debt.findUniqueOrThrow({ where: { id: debtId } })).voidedAt).not.toBeNull();

    const again = await recordRevenue(short(motorcycle.id, GAP), manager);
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: again.revenue.arrearsDebt!.id,
        date: DAY,
        amount: GAP,
        account: "CASH",
      },
      manager,
    );
    await expect(voidRevenue(again.revenue.id, "too late", manager)).rejects.toMatchObject({
      messageKey: "debt.arrearsCollected",
    });
  });

  it("refuses a gap that is not the one, a day with nobody on it, and a debt opened alone", async () => {
    const { motorcycle } = await ridden();
    await expect(recordRevenue(short(motorcycle.id, GAP - 1), manager)).rejects.toMatchObject({
      messageKey: "debt.arrearsIsTheGap",
    });
    const bare = await createMotorcycle({ number: 2 });
    await expect(recordRevenue(short(bare.id, GAP), manager)).rejects.toMatchObject({
      messageKey: "debt.arrearsNeedDriver",
    });
    await expect(
      recordRevenue({ ...short(motorcycle.id), reason: "GRANTED_DAY", arrears: GAP }, manager),
    ).rejects.toMatchObject({ messageKey: "debt.arrearsIsTheGap" });
    await expect(
      createDebt(
        {
          type: "DRIVER_ARREARS",
          driverId: (await createDriver()).id,
          initialAmount: GAP,
          contractedOn: DAY,
          clientMutationId: mutationId(),
        },
        manager,
      ),
    ).rejects.toMatchObject({ messageKey: "debt.arrearsWithTheDay" });
  });

  it("keeps the receivable when the day is corrected, for the new gap", async () => {
    const { motorcycle } = await ridden();
    const { revenue } = await recordRevenue(short(motorcycle.id, GAP), manager);
    const corrected = await correctRevenue(
      revenue.id,
      { ...short(motorcycle.id, GAP + 500), amount: TARGET - GAP - 500 },
      "counted again",
      manager,
    );
    expect(corrected.revenue.arrearsDebt?.initialAmount).toBe(GAP + 500);
    expect(corrected.revenue.arrearsDebt?.id).not.toBe(revenue.arrearsDebt!.id);
    expect(
      (await db.debt.findUniqueOrThrow({ where: { id: revenue.arrearsDebt!.id } })).voidedAt,
    ).not.toBeNull();
  });
});
