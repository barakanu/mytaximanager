import { prisma } from "@mtm/database";
import {
  type AccountBalances,
  type BusinessDay,
  CAPITAL_EXPENSE_CATEGORIES,
  type DayCoverage,
  addDays,
  businessDayToDate,
  endOfMonth,
  operatingResult,
  startOfMonth,
  toBusinessDay,
} from "@mtm/domain";
import {
  collectedArrears,
  outstandingTotals,
  writtenOffAdvances,
} from "../documents/debt-balances";
import { fleetValueOn } from "../fleet/motorcycles";
import { cashbookBalances } from "../ledger/balances";
import { type ExpenseCategoryTotal } from "../documents/expenses";
import { daysToRecord } from "./days-to-record";
import { performanceReport } from "./performance";
import { periodFigures } from "./dashboard";
import { maintenanceSetAside, operatingExpenses } from "./week";

/**
 * The month on one page, for the partners.
 *
 * What the manager used to write out by hand at the end of the month: what
 * each motorcycle brought in, what it cost, what is left, where the cash
 * stands and what is still owed. Every figure is the one the corresponding
 * screen shows, read through the same service, so the statement is a
 * summary of the books and never a second version of them.
 */

export interface StatementMotorcycle {
  readonly motorcycle: { readonly id: string; readonly number: number; readonly make: string };
  readonly actual: number;
  readonly adjustedTarget: number;
  readonly adjustedRate: number | null;
  readonly daysWorked: number;
  readonly operableDays: number;
  readonly unrecordedDays: number;
}

interface MonthComparison {
  readonly actual: number;
  readonly expenses: number;
  readonly result: number;
}

export interface MonthStatement {
  /** The first day of the month. */
  readonly month: BusinessDay;
  readonly from: BusinessDay;
  /** The last day of the month, or today for the month under way. */
  readonly to: BusinessDay;
  readonly takings: {
    readonly actual: number;
    readonly adjustedTarget: number;
    readonly adjustedRate: number | null;
    readonly operableDays: number;
    readonly daysWorked: number;
    readonly completenessRate: number | null;
  };
  /** The month's days still to record (`daysToRecord`), oldest first: the statement lists them. */
  readonly daysToRecord: readonly DayCoverage[];
  /** The motorcycles expected on the road that month, by fleet number. */
  readonly perMotorcycle: readonly StatementMotorcycle[];
  readonly expenses: {
    /** Live expenses of the month, motorcycle purchases left out. */
    readonly total: number;
    readonly byCategory: readonly ExpenseCategoryTotal[];
    /** Motorcycles bought in the month, booked as expenses: capital, listed apart. */
    readonly acquisitions: number;
  };
  /** Advances written off during the month: a loss, though no cash moved. */
  readonly writtenOff: number;
  /** Shortfalls brought back during the month. */
  readonly collectedArrears: number;
  /**
   * The operating result: takings less operating expenses, less the advances
   * written off, plus the shortfalls brought back.
   */
  readonly result: number;
  readonly maintenanceSetAside: number;
  readonly cash: {
    /** As the books stood at the end of the previous month. */
    readonly opening: AccountBalances;
    /** As they stood at the end of `to`. */
    readonly closing: AccountBalances;
  };
  readonly capital: {
    /** Put in by the partners during the month. */
    readonly contributions: number;
    /** Paid out to them during the month. */
    readonly payouts: number;
    /** Purchase price of the motorcycles owned at the end of `to`. */
    readonly fleetValue: number;
  };
  /** Still owed at the end of `to`, as the books read today. */
  readonly debts: {
    readonly supplier: number;
    readonly advances: number;
  };
  /** The same days of the month before, or null when nothing was recorded then. */
  readonly previous: MonthComparison | null;
}

async function capitalMovements(
  from: BusinessDay,
  to: BusinessDay,
): Promise<{ contributions: number; payouts: number }> {
  const range = { gte: businessDayToDate(from), lte: businessDayToDate(to) };
  const [contributions, payouts] = await Promise.all([
    prisma.contribution.aggregate({
      where: { voidedAt: null, date: range },
      _sum: { amount: true },
    }),
    prisma.payout.aggregate({ where: { voidedAt: null, date: range }, _sum: { amount: true } }),
  ]);
  return {
    contributions: contributions._sum.amount ?? 0,
    payouts: payouts._sum.amount ?? 0,
  };
}

/**
 * The month containing `day`, read up to `today`.
 *
 * The month before is compared over the same days: the 1st to the 25th
 * against the 1st to the 25th, a whole month against a whole month. Set
 * against the whole of the previous month, a month under way would always
 * read as a fall.
 */
export async function monthStatement(
  day: BusinessDay,
  today: BusinessDay,
): Promise<MonthStatement> {
  const month = startOfMonth(day);
  const from = month;
  const lastDay = endOfMonth(month);
  const to = lastDay < today ? lastDay : today;

  const previousStart = startOfMonth(addDays(from, -1));
  const previousEnd = endOfMonth(previousStart);
  // A finished month is set against the whole of the one before: April's 30
  // days against March's 31, not March 1 to 30.
  const previousSameDay = `${previousStart.slice(0, 8)}${to.slice(8)}`;
  const previousTo =
    to === lastDay || previousSameDay > previousEnd ? previousEnd : toBusinessDay(previousSameDay);

  const [
    report,
    costs,
    acquisitions,
    setAside,
    balances,
    capital,
    fleetValue,
    debts,
    before,
    writtenOff,
    arrears,
    toRecord,
  ] = await Promise.all([
    performanceReport(from, to),
    operatingExpenses(from, to),
    prisma.expense.aggregate({
      where: {
        voidedAt: null,
        category: { in: [...CAPITAL_EXPENSE_CATEGORIES] },
        date: { gte: businessDayToDate(from), lte: businessDayToDate(to) },
      },
      _sum: { amount: true },
    }),
    maintenanceSetAside(from, to),
    cashbookBalances(addDays(from, -1), to),
    capitalMovements(from, to),
    fleetValueOn(to),
    outstandingTotals(to),
    periodFigures(previousStart, previousTo),
    writtenOffAdvances(from, to),
    collectedArrears(from, to),
    daysToRecord(from, to),
  ]);

  const { overall } = report;
  return {
    month,
    from,
    to,
    takings: {
      actual: overall.actual,
      adjustedTarget: overall.adjustedTarget,
      adjustedRate: overall.adjustedRate,
      operableDays: overall.operableDays,
      daysWorked: overall.daysWorked,
      completenessRate: overall.completenessRate,
    },
    daysToRecord: toRecord,
    perMotorcycle: report.perMotorcycle
      .filter(({ performance }) => performance.operableDays > 0 || performance.actual > 0)
      .map(({ motorcycle, make, performance }) => ({
        motorcycle: { id: motorcycle.id, number: motorcycle.number, make },
        actual: performance.actual,
        adjustedTarget: performance.adjustedTarget,
        adjustedRate: performance.adjustedRate,
        daysWorked: performance.daysWorked,
        operableDays: performance.operableDays,
        unrecordedDays: performance.unrecordedDays,
      })),
    expenses: {
      total: costs.total,
      byCategory: costs.byCategory,
      acquisitions: acquisitions._sum.amount ?? 0,
    },
    writtenOff,
    collectedArrears: arrears,
    result: operatingResult(overall.actual, costs.total, writtenOff, arrears),
    maintenanceSetAside: setAside,
    cash: { opening: balances.opening, closing: balances.closing },
    capital: { ...capital, fleetValue },
    debts,
    previous:
      before.revenue === 0 &&
      before.expenses === 0 &&
      before.writtenOff === 0 &&
      before.collectedArrears === 0
        ? null
        : { actual: before.revenue, expenses: before.expenses, result: before.result },
  };
}
