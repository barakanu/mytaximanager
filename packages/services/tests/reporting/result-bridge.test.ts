import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay, type ExpenseCategory } from "@mtm/domain";
import { writeOffAdvance } from "../../src/documents/advances";
import { createDebt } from "../../src/documents/debts";
import { recordExpense } from "../../src/documents/expenses";
import { recordAdjustment } from "../../src/ledger/movements";
import { capitalReport } from "../../src/reporting/capital";
import { periodFigures, resultBreakdown } from "../../src/reporting/dashboard";
import { profitabilityReport } from "../../src/reporting/profitability";
import { monthStatement } from "../../src/reporting/statement";
import { weekStatement } from "../../src/reporting/week";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createDriver,
  createManager,
  createMotorcycle,
  createRider,
  mutationId,
  resetDatabase,
  takings,
} from "../support/helpers";

/**
 * The fleet's operating result and the motorcycles' direct margins are two
 * figures under two names, and they reconcile: the direct margins, less the
 * costs no motorcycle carries, less the costs of a motorcycle before it
 * entered service, less the advances written off, are the operating result —
 * the dashboard's for the month, the statement's, and the capital screen's
 * when the month holds everything ever recorded.
 */

const MONTH_START = toBusinessDay("2026-09-01");
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  await recordAdjustment(
    {
      clientMutationId: mutationId(),
      date: MONTH_START,
      account: "CASH",
      direction: "IN",
      amount: 2_000_000,
      reason: "float",
    },
    manager,
  );
});

async function spend(
  date: string,
  category: ExpenseCategory,
  amount: number,
  motorcycleId: string | null,
) {
  await recordExpense(
    {
      clientMutationId: mutationId(),
      date: toBusinessDay(date),
      category,
      amount,
      account: "CASH",
      motorcycleId,
      description: category,
      supplier: null,
    },
    manager,
  );
}

/** A month where everything the books hold happened. */
async function aMonth() {
  const riding = await createMotorcycle({ number: 1 });
  await createRider(riding.id, "Rider one");
  // Enters service mid-month: what it cost before that day is its launch.
  const newcomer = await createMotorcycle({ number: 2, enteredServiceOn: "2026-09-15" });
  await createRider(newcomer.id, "Rider two");

  await takings(manager, riding.id, "2026-09-08", 7_000);
  await takings(manager, riding.id, "2026-09-09", 5_000);
  await takings(manager, newcomer.id, "2026-09-16", 7_000);
  await spend("2026-09-10", "REPAIR", 4_000, riding.id);
  await spend("2026-09-17", "FUEL", 1_500, newcomer.id);
  await spend("2026-09-11", "INSURANCE", 12_000, newcomer.id);
  await spend("2026-09-12", "OTHER", 2_500, null);
  // Capital, not operating: in no result.
  await spend("2026-09-13", "ACQUISITION", 300_000, null);

  const driver = await createDriver("Leaving");
  const { debt } = await createDebt(
    {
      type: "DRIVER_LOAN",
      driverId: driver.id,
      initialAmount: 20_000,
      contractedOn: MONTH_START,
      account: "CASH",
      clientMutationId: mutationId(),
    },
    manager,
  );
  await writeOffAdvance({ id: debt.id, reason: "left for good" }, manager);
}

describe("the operating result and the direct margins", () => {
  it("add up, piece by piece, for one month", async () => {
    await aMonth();

    const breakdown = await resultBreakdown(MONTH_START, TODAY);
    expect(breakdown).toEqual({
      directMargin: 7_000 + 5_000 + 7_000 - 4_000 - 1_500,
      fleetCosts: 2_500,
      launchCosts: 12_000,
      writtenOff: 20_000,
      collectedArrears: 0,
      result: 7_000 + 5_000 + 7_000 - 4_000 - 1_500 - 2_500 - 12_000 - 20_000,
    });

    // The dashboard's result for the month is the bridge's.
    const figures = await periodFigures(MONTH_START, TODAY);
    expect(figures.writtenOff).toBe(20_000);
    expect(figures.result).toBe(breakdown.result);

    // The profitability rows are the direct margins: the month holds them all.
    const rows = await profitabilityReport(TODAY);
    const margins = rows.reduce((sum, row) => sum + row.operatingResult, 0);
    expect(margins).toBe(breakdown.directMargin);
    // What each motorcycle cost before it rode is in its launch, not its margin.
    const newcomer = rows.find((row) => row.motorcycle.number === 2);
    expect(newcomer?.launchInvestment).toBe(500_000 + 12_000);

    // The statement and the capital screen say the same result.
    expect((await monthStatement(MONTH_START, TODAY)).result).toBe(breakdown.result);
    expect((await capitalReport(TODAY)).operatingResult).toBe(breakdown.result);
  });

  it("shows an advance written off in the result of the week it was written off", async () => {
    await aMonth();
    // The write-off was made today, a Sunday: this week's, not the loan's.
    const week = await weekStatement(TODAY, TODAY);
    expect(week.writtenOff).toBe(20_000);
    expect(week.net).toBe(week.actual - week.expenses - 20_000);
    const loanWeek = await weekStatement(MONTH_START, TODAY);
    expect(loanWeek.writtenOff).toBe(0);
  });
});
