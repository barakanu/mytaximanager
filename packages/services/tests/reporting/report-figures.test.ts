import { LEGACY_FLEET_ID } from "@mtm/database";
import { beforeEach, describe, expect, it } from "vitest";
import {
  OPERATION,
  addDays,
  businessDayOf,
  businessDayToDate,
  dateToBusinessDay,
  toBusinessDay,
  type BusinessDay,
} from "@mtm/domain";
import { recordContribution } from "../../src/documents/contributions";
import { createDebt } from "../../src/documents/debts";
import { recordRepayment } from "../../src/documents/repayments";
import { recordExpense } from "../../src/documents/expenses";
import { accountBalances, cashbookBalances, cashflowTotals } from "../../src/ledger/balances";
import { recordAdjustment, recordTransfer } from "../../src/ledger/movements";
import { capitalReport } from "../../src/reporting/capital";
import { dashboardSummary, lastEntryReceivedAt } from "../../src/reporting/dashboard";
import {
  motorcyclesMissingRevenue,
  performanceReport,
  todayOverview,
} from "../../src/reporting/performance";
import { profitabilityReport } from "../../src/reporting/profitability";
import { recordRevenue, voidRevenue } from "../../src/documents/revenues";
import { monthStatement } from "../../src/reporting/statement";
import { recordMotorcycleSale } from "../../src/documents/sales";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { operatingTerms, resetOperatingTermsCache } from "../../src/shared/terms";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  db,
  mutationId,
  resetDatabase,
  restoreSeededTerms,
  takings,
} from "../support/helpers";
import { csvLines, readCsv } from "../support/csv";
import type { Actor } from "../../src/shared/actor";
import { clockAt, restoreClock, TODAY } from "../support/clock";

/**
 * Figures that have to agree with each other, and with the day they describe.
 *
 * Every screen derives its numbers from the same rows, so any two of them that
 * disagree mean one of them is answering a different question from the one on
 * its label. These tests pin the questions.
 */

const DAY = toBusinessDay("2026-09-07");
let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

/**
 * Writes what follows on the afternoon of `day`. An "as of" figure counts only
 * what had been written by the end of its day, so a record meant to be in one
 * has to be written on time.
 */
function writeOn(day: BusinessDay): void {
  // Only `Date`: the database driver's timers must keep running for real.
  clockAt(new Date(`${day}T14:00:00.000Z`));
}

function sum(
  rows: readonly { readonly actual: number; readonly target: number }[],
  key: "actual" | "target",
): number {
  return rows.reduce((total, row) => total + row[key], 0);
}

describe("money in and money out", () => {
  it("leaves a transfer out across both accounts, and counts it on one", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 50_000,
        reason: "x",
      },
      manager,
    );
    await recordTransfer(
      {
        clientMutationId: mutationId(),
        date: DAY,
        amount: 10_000,
        from: "CASH",
        to: "MAINTENANCE_FUND",
        label: "top-up",
      },
      manager,
    );

    expect(await cashflowTotals(DAY, DAY)).toEqual({ moneyIn: 50_000, moneyOut: 0, net: 50_000 });
    expect(await cashflowTotals(DAY, DAY, "CASH")).toEqual({
      moneyIn: 50_000,
      moneyOut: 10_000,
      net: 40_000,
    });
    expect(await cashflowTotals(DAY, DAY, "MAINTENANCE_FUND")).toEqual({
      moneyIn: 10_000,
      moneyOut: 0,
      net: 10_000,
    });
  });

  it("counts a voided day's takings as nothing in and nothing out", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    const today = TODAY;
    const revenue = await takings(manager, motorcycle.id, today);
    await voidRevenue(revenue.id, "wrong motorcycle", manager);

    expect(await cashflowTotals(today, today)).toEqual({ moneyIn: 0, moneyOut: 0, net: 0 });
  });
});

describe("the dashboard headline", () => {
  it("reports what the period on screen earned, beside the period before", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    const expense = (date: BusinessDay, amount: number, category: "REPAIR" | "ACQUISITION") =>
      recordExpense(
        {
          clientMutationId: mutationId(),
          date,
          category,
          amount,
          account: "CASH",
          motorcycleId: motorcycle.id,
          description: category,
          supplier: null,
        },
        manager,
      );
    await takings(manager, motorcycle.id, "2026-08-10", 7_000);
    const voided = await takings(manager, motorcycle.id, "2026-08-11", 6_000);
    await voidRevenue(voided.id, "typed twice", manager);
    await expense(toBusinessDay("2026-08-12"), 2_500, "REPAIR");
    // Capital spent, already in the fleet's value: not a cost of the week.
    await expense(toBusinessDay("2026-08-12"), 500_000, "ACQUISITION");
    await takings(manager, motorcycle.id, "2026-08-04", 6_000);
    await expense(toBusinessDay("2026-08-05"), 1_000, "REPAIR");

    const summary = await dashboardSummary(
      TODAY,
      toBusinessDay("2026-08-10"),
      toBusinessDay("2026-08-16"),
      {
        from: toBusinessDay("2026-08-03"),
        to: toBusinessDay("2026-08-09"),
      },
    );
    expect(summary.figures).toEqual({
      revenue: 7_000,
      expenses: 2_500,
      writtenOff: 0,
      collectedArrears: 0,
      result: 4_500,
    });
    expect(summary.previous).toEqual({
      revenue: 6_000,
      expenses: 1_000,
      writtenOff: 0,
      collectedArrears: 0,
      result: 5_000,
    });
    // The cash is the cash now, whatever the period: everything still live.
    expect(summary.balances.total).toBe(7_000 + 6_000 - 2_500 - 500_000 - 1_000);

    expect(
      (await dashboardSummary(TODAY, toBusinessDay("2026-08-10"), toBusinessDay("2026-08-16")))
        .previous,
    ).toBeNull();
  });

  it("reads a short period week by week, each week clipped to the period", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    await takings(manager, motorcycle.id, "2026-08-05", 6_000);
    await takings(manager, motorcycle.id, "2026-08-10", 7_000);

    // Wednesday 5 to Tuesday 11 August: the end of one week, the start of the next.
    const report = await performanceReport(
      toBusinessDay("2026-08-05"),
      toBusinessDay("2026-08-11"),
    );
    expect(report.trend.granularity).toBe("week");
    expect(report.trend.points.map((point) => [point.start, point.actual])).toEqual([
      ["2026-08-03", 6_000],
      ["2026-08-10", 7_000],
    ]);
    expect(sum(report.trend.points, "actual")).toBe(report.overall.actual);
    expect(sum(report.trend.points, "target")).toBe(report.overall.adjustedTarget);
  });

  it("reads a long period month by month, each month clipped to the period", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    await takings(manager, motorcycle.id, "2026-03-31", 6_000);
    await takings(manager, motorcycle.id, "2026-04-01", 7_000);
    await takings(manager, motorcycle.id, "2026-08-14", 8_000);

    const report = await performanceReport(
      toBusinessDay("2026-03-15"),
      toBusinessDay("2026-08-14"),
    );
    expect(report.trend.granularity).toBe("month");
    expect(report.trend.points.map((point) => [point.start, point.actual])).toEqual([
      ["2026-03-01", 6_000],
      ["2026-04-01", 7_000],
      ["2026-05-01", 0],
      ["2026-06-01", 0],
      ["2026-07-01", 0],
      ["2026-08-01", 8_000],
    ]);
    expect(sum(report.trend.points, "actual")).toBe(report.overall.actual);
    expect(sum(report.trend.points, "target")).toBe(report.overall.adjustedTarget);
  });

  it("reads years of books by quarter, then by year, and the bars still add up", async () => {
    const motorcycle = await createMotorcycle({
      dailyTarget: 6_000,
      maintenanceShare: 1_000,
      acquiredOn: "2019-06-01",
      enteredServiceOn: "2019-06-03",
    });
    await takings(manager, motorcycle.id, "2024-02-29", 6_000);
    await takings(manager, motorcycle.id, "2026-08-14", 8_000);

    const byQuarter = await performanceReport(
      toBusinessDay("2024-02-01"),
      toBusinessDay("2026-08-14"),
    );
    expect(byQuarter.trend.granularity).toBe("quarter");
    expect(byQuarter.trend.points).toHaveLength(11);
    expect(byQuarter.trend.points[0]).toMatchObject({ start: "2024-01-01", actual: 6_000 });
    expect(byQuarter.trend.points.at(-1)).toMatchObject({ start: "2026-07-01", actual: 8_000 });
    expect(sum(byQuarter.trend.points, "actual")).toBe(byQuarter.overall.actual);
    expect(sum(byQuarter.trend.points, "target")).toBe(byQuarter.overall.adjustedTarget);

    const byYear = await performanceReport(
      toBusinessDay("2019-06-03"),
      toBusinessDay("2026-08-14"),
    );
    expect(byYear.trend.granularity).toBe("year");
    expect(byYear.trend.points.map((point) => [point.start, point.actual])).toEqual([
      ["2019-01-01", 0],
      ["2020-01-01", 0],
      ["2021-01-01", 0],
      ["2022-01-01", 0],
      ["2023-01-01", 0],
      ["2024-01-01", 6_000],
      ["2025-01-01", 0],
      ["2026-01-01", 8_000],
    ]);
    expect(sum(byYear.trend.points, "actual")).toBe(byYear.overall.actual);
    expect(sum(byYear.trend.points, "target")).toBe(byYear.overall.adjustedTarget);
  });

  it("says when the latest entry reached the books, not the day it is about", async () => {
    expect(await lastEntryReceivedAt()).toBeNull();
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    writeOn(toBusinessDay("2026-09-01"));
    await takings(manager, motorcycle.id, "2026-08-20");
    writeOn(toBusinessDay("2026-09-03"));
    // Backdated: about August, received in September.
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-08-02"),
        category: "FUEL",
        amount: 1_500,
        account: "CASH",
        motorcycleId: null,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );
    restoreClock();

    const at = await lastEntryReceivedAt();
    expect(at && businessDayOf(at, (await operatingTerms()).timeZone)).toBe("2026-09-03");
    expect(
      (await dashboardSummary(TODAY, toBusinessDay("2026-08-01"), toBusinessDay("2026-08-31")))
        .lastEntryAt,
    ).toEqual(at);
  });

  it("counts the fleet by its dates", async () => {
    const today = TODAY;
    await createMotorcycle({ number: 1, enteredServiceOn: toBusinessDay("2026-01-05") });
    // Bought, not yet on the road.
    await createMotorcycle({ number: 2, enteredServiceOn: addDays(today, 10) });
    // Sold last month.
    const sold = await createMotorcycle({
      number: 3,
      enteredServiceOn: toBusinessDay("2026-01-05"),
    });
    await db.motorcycle.update({
      where: { id: sold.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(addDays(today, -30)) },
    });

    const summary = await dashboardSummary(TODAY, DAY, DAY);
    expect(summary.fleetSize).toBe(2);
    expect(summary.activeCount).toBe(1);
  });
});

describe("profitability as of a day", () => {
  it("keeps a figure shared for a past day when a record is voided afterwards", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    writeOn(DAY);
    const revenue = await takings(manager, motorcycle.id, DAY);
    restoreClock();

    const before = await profitabilityReport(DAY);
    await voidRevenue(revenue.id, "wrong motorcycle", manager);
    const after = await profitabilityReport(DAY);

    expect(after[0]?.cumulativeRevenue).toBe(before[0]?.cumulativeRevenue);
    expect(after[0]?.cumulativeRevenue).toBe(6_000);

    const today = TODAY;
    expect((await profitabilityReport(today))[0]?.cumulativeRevenue).toBe(0);
  });

  it("does not count a purchase booked as an expense on top of the purchase price", async () => {
    const motorcycle = await createMotorcycle({ purchasePrice: 850_000 });
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: toBusinessDay("2026-01-02"),
        category: "ACQUISITION",
        amount: 850_000,
        account: "CASH",
        motorcycleId: motorcycle.id,
        description: "Purchase",
        supplier: null,
      },
      manager,
    );

    const [report] = await profitabilityReport(DAY);
    expect(report?.launchInvestment).toBe(850_000);

    // Nor as an operating loss on the capital screen: it is in the fleet value.
    const capital = await capitalReport(TODAY);
    expect(capital.operatingResult).toBe(0);
    expect(capital.fleetValue).toBe(850_000);
  });

  it("stops projecting a motorcycle once it has left the fleet", async () => {
    const motorcycle = await createMotorcycle({ purchasePrice: 900_000 });
    await takings(manager, motorcycle.id, DAY);
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(DAY) },
    });

    const today = TODAY;
    const [report] = await profitabilityReport(today);
    expect(report?.hasLeftService).toBe(true);
    expect(report?.estimatedWeeksLeft).toBeNull();
  });

  it("starts a motorcycle on the road before the books from what it had paid back", async () => {
    // The books open on 1 September; the motorcycle has run since March.
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-09-01'`);
    resetOperatingTermsCache();
    try {
      const { id } = await upsertMotorcycle(
        {
          number: 4,
          make: "Test",
          status: "ACTIVE",
          acquiredOn: toBusinessDay("2026-03-02"),
          enteredServiceOn: toBusinessDay("2026-03-09"),
          purchasePrice: 500_000,
          recoveredBeforeBooks: 300_000,
          dailyTarget: 6_000,
          maintenanceShare: 1_000,
        },
        manager,
        TODAY,
      );
      writeOn(DAY);
      await takings(manager, id, DAY, 6_000);
      restoreClock();

      const [report] = await profitabilityReport(DAY);
      expect(report?.recoveredBeforeBooks).toBe(300_000);
      expect(report?.cumulativeRevenue).toBe(6_000);
      expect(report?.remainingToRecover).toBe(500_000 - 300_000 - 6_000);
      // One week of the books, not the six months it has been on the road.
      expect(report?.weeklyPace).toBe(6_000);
    } finally {
      await restoreSeededTerms();
    }
  });
});

describe("the screens agree", () => {
  it("shows the same cash on the capital screen, the cash book and the dashboard", async () => {
    const motorcycle = await createMotorcycle({ dailyTarget: 6_000, maintenanceShare: 1_000 });
    const partner = await createPartner();
    await recordContribution(
      {
        clientMutationId: mutationId(),
        date: DAY,
        partnerId: partner.id,
        amount: 300_000,
        foreignAmount: null,
        foreignFees: null,
        reference: null,
        purpose: null,
      },
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );
    await takings(manager, motorcycle.id, DAY);
    await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 2_500,
        account: "CASH",
        motorcycleId: motorcycle.id,
        description: "Fuel",
        supplier: null,
      },
      manager,
    );

    const today = TODAY;
    const [capital, book, dashboard, balances] = await Promise.all([
      capitalReport(today),
      cashbookBalances(addDays(today, -1), today),
      dashboardSummary(TODAY, DAY, DAY),
      accountBalances(),
    ]);

    expect(capital.cashOnHand).toBe(balances.total);
    expect(book.closing.total).toBe(balances.total);
    expect(dashboard.balances.total).toBe(balances.total);
    expect(balances.total).toBe(300_000 + 6_000 - 2_500);
    // Performance's collected equals the takings recorded, day off or not.
    expect(dashboard.performance.overall.actual).toBe(6_000);
  });
});

describe("the debts export", () => {
  it("includes a debt still owed when the period began, counted to its last day", async () => {
    writeOn(toBusinessDay("2026-03-01"));
    const { debt } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Garage Curie",
        initialAmount: 100_000,
        contractedOn: toBusinessDay("2026-03-01"),
      },
      manager,
    );
    writeOn(toBusinessDay("2026-06-10"));
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: toBusinessDay("2026-06-10"),
        amount: 40_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    // After the period: must not be counted in it.
    writeOn(toBusinessDay("2026-08-10"));
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: debt.id,
        date: toBusinessDay("2026-08-10"),
        amount: 60_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    // Opened and settled before the period: not part of it.
    writeOn(toBusinessDay("2026-02-01"));
    const { debt: old } = await createDebt(
      {
        clientMutationId: mutationId(),
        type: "SUPPLIER",
        counterparty: "Pièces Torricelli",
        initialAmount: 10_000,
        contractedOn: toBusinessDay("2026-02-01"),
      },
      manager,
    );
    writeOn(toBusinessDay("2026-02-15"));
    await recordRepayment(
      {
        clientMutationId: mutationId(),
        debtId: old.id,
        date: toBusinessDay("2026-02-15"),
        amount: 10_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    restoreClock();

    const [header, ...rows] = csvLines(
      await readCsv("debts", toBusinessDay("2026-06-01"), toBusinessDay("2026-06-30")),
    );
    const columns = header!.split(",");
    const at = (row: string, name: string) => row.split(",")[columns.indexOf(name)];

    expect(rows).toHaveLength(1);
    expect(at(rows[0]!, "debt_id")).toBe(debt.id);
    expect(at(rows[0]!, "as_of")).toBe("2026-06-30");
    expect(at(rows[0]!, "repaid_minor_units")).toBe("40000");
    expect(at(rows[0]!, "outstanding_minor_units")).toBe("60000");
    expect(at(rows[0]!, "settled")).toBe("no");
  });
});

describe("the fleet on the capital screen", () => {
  it("counts a motorcycle marked sold until its leaving day, as the dashboard does", async () => {
    const today = TODAY;
    const leaving = addDays(today, 10);
    const motorcycle = await createMotorcycle({ number: 30, purchasePrice: 800_000 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(leaving) },
    });

    expect((await capitalReport(today)).fleetValue).toBe(800_000);
    expect((await dashboardSummary(TODAY, today, today)).fleetSize).toBe(1);
  });

  it("counts a motorcycle sold today once: in the cash, not in the fleet", async () => {
    const today = TODAY;
    const motorcycle = await createMotorcycle({ number: 30, purchasePrice: 800_000 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(today) },
    });
    await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: today,
        amount: 600_000,
        account: "CASH",
        note: null,
      },
      manager,
    );

    const capital = await capitalReport(TODAY);
    expect(capital.fleetValue).toBe(0);
    expect(capital.cashOnHand).toBe(600_000);
  });

  it("lets a motorcycle go on its leaving day on the dashboard as on the capital screen", async () => {
    // One rule (`isOwnedOn`) for both: the day it leaves, neither counts it.
    const today = TODAY;
    await createMotorcycle({ number: 31, purchasePrice: 700_000 });
    const leaving = await createMotorcycle({ number: 32, purchasePrice: 800_000 });
    await db.motorcycle.update({
      where: { id: leaving.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(today) },
    });

    const capital = await capitalReport(today);
    const dashboard = await dashboardSummary(TODAY, today, today);
    const statement = await monthStatement(today, TODAY);
    expect(capital.fleetValue).toBe(700_000);
    expect(statement.capital.fleetValue).toBe(capital.fleetValue);
    expect(dashboard.fleetSize).toBe(1);
    expect(dashboard.activeCount).toBeLessThanOrEqual(dashboard.fleetSize);
  });
});

describe("a void's day", () => {
  it("is the fleet's day of the instant the record was voided, on both sides", async () => {
    const motorcycle = await createMotorcycle({ number: 31 });
    const revenue = await takings(manager, motorcycle.id, DAY);
    await voidRevenue(revenue.id, "typed on the wrong day", manager);
    const voided = await db.revenue.findUniqueOrThrow({ where: { id: revenue.id } });

    const reversal = await db.ledgerEntry.findFirstOrThrow({
      where: { revenueId: revenue.id, reversesId: { not: null } },
    });
    const terms = await operatingTerms();
    expect(dateToBusinessDay(reversal.date)).toBe(businessDayOf(voided.voidedAt!, terms.timeZone));
  });
});

describe("each report, read over live rows", () => {
  it("builds a performance report for a week with one recorded day", async () => {
    const motorcycle = await createMotorcycle({ number: 1, enteredServiceOn: DAY });
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: OPERATION.defaultDailyTarget,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );

    const report = await performanceReport(DAY, toBusinessDay("2026-09-11"));
    expect(report.overall.actual).toBe(OPERATION.defaultDailyTarget);
    expect(report.perMotorcycle).toHaveLength(1);
    expect(report.trend.points.length).toBeGreaterThan(0);
  });

  it("lists motorcycles still missing an entry", async () => {
    const missed = await createMotorcycle({ number: 1, enteredServiceOn: DAY });
    await createRider(missed.id, "Rider 1");
    const recorded = await createMotorcycle({ number: 2, enteredServiceOn: DAY });
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: recorded.id,
        date: DAY,
        amount: OPERATION.defaultDailyTarget,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );

    // Voided takings are no entry; a motorcycle off the road owed none.
    const voided = await createMotorcycle({ number: 3, enteredServiceOn: DAY });
    await createRider(voided.id, "Rider 3");
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: voided.id,
        date: DAY,
        amount: OPERATION.defaultDailyTarget,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );
    await voidRevenue(revenue.id, "Entered on the wrong motorcycle", manager);
    const retired = await createMotorcycle({ number: 4 });
    await db.motorcycle.update({
      where: { id: retired.id },
      data: { leftServiceOn: businessDayToDate(addDays(DAY, -1)) },
    });
    await createMotorcycle({ number: 5, enteredServiceOn: addDays(DAY, 1) });
    // Nobody rides it: a day with no driver is a loss, not an entry owed.
    await createMotorcycle({ number: 6, enteredServiceOn: DAY });
    // At the garage: its stand-down answers for the day.
    const atTheGarage = await createMotorcycle({ number: 7, enteredServiceOn: DAY });
    await createRider(atTheGarage.id, "Rider 7");
    await db.motorcycleStandDown.create({
      data: { motorcycleId: atTheGarage.id, startsOn: businessDayToDate(DAY), reason: "REPAIR" },
    });

    const missing = await motorcyclesMissingRevenue(DAY);
    expect(missing.map((row) => row.number)).toEqual([1, 3]);
  });

  it("summarises the week around a given day", async () => {
    const motorcycle = await createMotorcycle({ number: 1, enteredServiceOn: DAY });
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: OPERATION.defaultDailyTarget,
        type: "FULL_DAY",
        reason: null,
        note: null,
      },
      manager,
    );

    const { week: summary } = await todayOverview(DAY, DAY);
    expect(summary.from).toBe("2026-09-07");
    expect(summary.to).toBe("2026-09-13");
    expect(summary.actual).toBe(OPERATION.defaultDailyTarget);
  });

  it("builds capital and profitability figures from live rows", async () => {
    const partner = await createPartner();
    await createMotorcycle({ number: 1, purchasePrice: 500_000, enteredServiceOn: DAY });
    await recordContribution(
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
      { id: managerId, role: "MANAGER", fleetId: LEGACY_FLEET_ID },
    );

    const capital = await capitalReport(TODAY);
    expect(capital.contributedCapital).toBe(500_000);
    expect(capital.fleetValue).toBe(500_000);
    expect(capital.cashOnHand).toBe(500_000);

    const profitability = await profitabilityReport(DAY);
    expect(profitability).toHaveLength(1);

    const dashboard = await dashboardSummary(TODAY, DAY, DAY);
    expect(dashboard.fleetSize).toBe(1);
    expect(dashboard.balances.total).toBe(500_000);
  });
});
