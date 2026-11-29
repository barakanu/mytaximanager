import { beforeEach, describe, expect, it } from "vitest";
import { accountBalances, cashflowTotals } from "../../src/ledger/balances";
import { recordAdjustment, recordTransfer, voidLedgerGroup } from "../../src/ledger/movements";
import { createManager, mutationId, resetDatabase } from "../support/helpers";
import { toBusinessDay } from "@mtm/domain";
import { TODAY } from "../support/clock";

beforeEach(resetDatabase);

describe("cashflowTotals", () => {
  it("sums money in and out in the database, not in the process", async () => {
    const manager = await createManager();
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-01"),
        account: "CASH",
        direction: "IN",
        amount: 10_000,
        reason: "in",
      },
      manager,
    );
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-02"),
        account: "CASH",
        direction: "OUT",
        amount: 3_000,
        reason: "out",
      },
      manager,
    );
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-08-31"),
        account: "CASH",
        direction: "IN",
        amount: 1_000,
        reason: "the day before the window opens",
      },
      manager,
    );

    const totals = await cashflowTotals(toBusinessDay("2026-09-01"), toBusinessDay("2026-09-10"));
    expect(totals).toEqual({ moneyIn: 10_000, moneyOut: 3_000, net: 7_000 });
  });
});

describe("cashflowTotals on one account", () => {
  it("counts a transfer leg's reversal on the side its leg fell, so a voided transfer moved nothing", async () => {
    const manager = await createManager();
    const { groupId } = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-02"),
        amount: 12_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "weekly top-up",
      },
      manager,
    );
    const from = toBusinessDay("2026-09-01");
    const to = TODAY;
    expect(await cashflowTotals(from, to, "CASH")).toEqual({
      moneyIn: 0,
      moneyOut: 12_000,
      net: -12_000,
    });

    await voidLedgerGroup(groupId, "moved the wrong way", manager);

    expect(await cashflowTotals(from, to, "CASH")).toEqual({ moneyIn: 0, moneyOut: 0, net: 0 });
    expect(await cashflowTotals(from, to, "MAINTENANCE_FUND")).toEqual({
      moneyIn: 0,
      moneyOut: 0,
      net: 0,
    });
    expect(await cashflowTotals(from, to)).toEqual({ moneyIn: 0, moneyOut: 0, net: 0 });
  });
});

describe("recordTransfer", () => {
  it("moves the same amount between accounts as two linked legs", async () => {
    const manager = await createManager();
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-01"),
        account: "CASH",
        direction: "IN",
        amount: 50_000,
        reason: "seed",
      },
      manager,
    );

    const first = await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-09-02"),
        amount: 12_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "weekly top-up",
      },
      manager,
    );
    expect(first.alreadyRecorded).toBe(false);

    const balances = await accountBalances();
    expect(balances.cash).toBe(38_000);
    expect(balances.maintenanceFund).toBe(12_000);

    const replay = await recordTransfer(
      {
        clientMutationId: first.groupId,
        date: toBusinessDay("2026-09-02"),
        amount: 12_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "weekly top-up",
      },
      manager,
    );
    expect(replay.alreadyRecorded).toBe(true);
    expect(await accountBalances()).toEqual(balances);
  });
});
