import { beforeEach, describe, expect, it } from "vitest";
import { OPERATION, toBusinessDay as day } from "@mtm/domain";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { journal, ledgerLinesOf } from "../../src/ledger/journal";
import {
  createManager,
  createMotorcycle,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";

/**
 * The lines a record's own page lists.
 *
 * A day's takings and an expense are read on their pages with the journal
 * lines they wrote: which account each share went to, and — once the record
 * is voided — the line that gave the money back. The read must answer for one
 * record only, in the order the lines were posted, and carry enough of each
 * line for the page to strike a reversed leg through.
 */

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

const byAccount = <T extends { account: string }>(lines: readonly T[]) =>
  [...lines].sort((a, b) => a.account.localeCompare(b.account));

describe("ledgerLinesOf", () => {
  it("lists a day's takings as the share each account received, and no other day's", async () => {
    const motorcycle = await createMotorcycle();
    const revenue = await takings(manager, motorcycle.id, "2026-09-07");
    await takings(manager, motorcycle.id, "2026-09-08");

    const lines = byAccount(await ledgerLinesOf({ revenueId: revenue.id }));

    expect(lines.map((line) => [line.account, line.amount, line.kind])).toEqual([
      ["CASH", OPERATION.defaultDailyTarget - OPERATION.defaultMaintenanceShare, "REVENUE"],
      ["MAINTENANCE_FUND", OPERATION.defaultMaintenanceShare, "REVENUE"],
    ]);
    for (const line of lines) {
      expect(line.reversesId).toBeNull();
      expect(line.reversedBy).toBeNull();
      expect(line.createdBy?.id).toBe(managerId);
    }
  });

  it("lists an expense's one leg, then the line that reversed it once voided", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-09-07"),
        category: "REPAIR",
        amount: 18_000,
        account: "MAINTENANCE_FUND",
        motorcycleId: null,
        description: "Clutch",
        supplier: null,
      },
      manager,
    );
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-09-07"),
        category: "FUEL",
        amount: 2_500,
        account: "CASH",
        motorcycleId: null,
        description: "Another record entirely",
        supplier: null,
      },
      manager,
    );

    const live = await ledgerLinesOf({ expenseId: expense.id });
    expect(live.map((line) => [line.account, line.amount, line.kind])).toEqual([
      ["MAINTENANCE_FUND", -18_000, "EXPENSE"],
    ]);

    await voidExpense(expense.id, "paid twice", manager);

    const afterVoid = await ledgerLinesOf({ expenseId: expense.id });
    expect(afterVoid).toHaveLength(2);
    const [leg, reversal] = afterVoid as [(typeof afterVoid)[0], (typeof afterVoid)[0]];
    // The leg first, now marked as reversed; then the reversal, pointing back
    // at it, giving the account its money back, and signed by whoever voided.
    expect(leg.id).toBe(live[0]!.id);
    expect(leg.reversedBy?.id).toBe(reversal.id);
    expect(reversal.reversesId).toBe(leg.id);
    expect(reversal.amount).toBe(18_000);
    expect(reversal.account).toBe("MAINTENANCE_FUND");
    expect(reversal.createdBy?.id).toBe(managerId);
  });
});

describe("journal search", () => {
  it("matches a description, and a blank search does not narrow the page", async () => {
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-09-07"),
        category: "REPAIR",
        amount: 18_000,
        account: "MAINTENANCE_FUND",
        motorcycleId: null,
        description: "Clutch cable",
        supplier: null,
      },
      manager,
    );
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: day("2026-09-07"),
        category: "FUEL",
        amount: 2_500,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );

    const found = await journal({ q: "clutch", limit: 20 });
    expect(found.map((entry) => entry.expense?.description)).toEqual(["Clutch cable"]);

    const blank = await journal({ q: "   ", limit: 20 });
    expect(blank.length).toBeGreaterThan(found.length);
  });
});
