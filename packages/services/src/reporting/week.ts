import { prisma } from "@mtm/database";
import {
  type AccountBalances,
  type BusinessDay,
  type DayCoverage,
  DayKind,
  type ShortfallReason,
  type StandDownReason,
  addDays,
  daysBetween,
  dayKindOn,
  endOfWeek,
  expectationOf,
  isOperatingCategory,
  operatingResult,
  startOfWeek,
} from "@mtm/domain";
import { ridersOn } from "../fleet/assignments";
import { dayRange } from "../shared/day-window";
import { collectedArrears, writtenOffAdvances } from "../documents/debt-balances";
import { type ExpenseCategoryTotal, expenseTotalsByCategory } from "../documents/expenses";
import { accountBalances } from "../ledger/balances";
import { daysToRecord } from "./days-to-record";
import { performanceWithCalendar } from "./performance";
import { periodFigures } from "./dashboard";
import { type TakingsDay, takingsDetail } from "./takings-detail";

/**
 * The week as the manager reports it: one motorcycle per row, one day per
 * column, and the figures the partners compare it with.
 *
 * Everything here is read through the same reports the other screens use —
 * the performance calculation for the takings, the expense breakdown for the
 * costs — so the week never disagrees with the month it is part of. What it
 * adds is the grid: which day of which motorcycle brought what in, and, just
 * as important, which day nobody has entered yet.
 */

/**
 * What one cell of the grid says.
 *
 * `MISSING` and `NONE` are kept apart on purpose: a day recorded with nothing
 * in is an answer ("rain"), a day with nothing recorded is a question, and a
 * week where the two look alike is a week nobody can trust. `AHEAD` is a
 * due day of the week under way that has not happened yet — not missing,
 * not idle, simply not reached. With nothing recorded, the day's expectation
 * answers the rest (`expectationOf`): `STOOD_DOWN`, the motorcycle was
 * declared off the road; `NO_DRIVER`, nobody was on duty, a loss nobody had to
 * type; `NOT_IN_SERVICE`, it owed nothing — before it entered service, after
 * it left, or the driver's day or a rest day.
 */
type WeekDayState =
  "RECORDED" | "NONE" | "MISSING" | "STOOD_DOWN" | "NO_DRIVER" | "NOT_IN_SERVICE" | "AHEAD";

export interface WeekDay {
  readonly day: BusinessDay;
  readonly state: WeekDayState;
  /** What was recorded; zero unless `RECORDED`. */
  readonly amount: number;
  /** Why a recorded day fell short, or null. */
  readonly reason: ShortfallReason | null;
  /** Why a `STOOD_DOWN` day was off the road; null for every other state. */
  readonly standDown: StandDownReason | null;
  /** The record behind a `RECORDED` or `NONE` cell, for the link to it. */
  readonly revenueId: string | null;
  /** What a recorded day set aside for maintenance; zero otherwise. */
  readonly maintenanceShare: number;
}

interface WeekMotorcycle {
  readonly motorcycle: { readonly id: string; readonly number: number; readonly make: string };
  /** Who rode it at the end of the week; `null` when nobody was assigned. */
  readonly rider: { readonly id: string; readonly name: string } | null;
  /** One cell per column of `WeekStatement.days`, in the same order. */
  readonly days: readonly WeekDay[];
  /** Everything this motorcycle brought in over the week. */
  readonly total: number;
  readonly daysWorked: number;
  readonly operableDays: number;
  readonly adjustedTarget: number;
  readonly adjustedRate: number | null;
}

interface WeekComparison {
  readonly actual: number;
  readonly expenses: number;
  readonly net: number;
}

export interface WeekStatement {
  /** The Monday. */
  readonly from: BusinessDay;
  /**
   * The last day the figures cover: the Sunday, or today for the week under
   * way. Nothing is owed for a day that has not happened, so the target and
   * the count of days not entered stop here rather than at the end of the week.
   */
  readonly to: BusinessDay;
  /**
   * The grid's columns: the days the week in force makes due, plus any other
   * day of the week something was recorded on — a driver who came in on a
   * Saturday is real cash, and a row whose total is not the sum of its cells
   * is a row somebody has to check by hand.
   */
  readonly days: readonly BusinessDay[];
  /** The motorcycles expected on the road that week, by fleet number. */
  readonly rows: readonly WeekMotorcycle[];
  /**
   * What the fleet brought in on each column of `days`, in the same order:
   * the grid's foot, which adds up to `actual` as each row adds up to its total.
   */
  readonly dayTotals: readonly number[];
  readonly actual: number;
  readonly adjustedTarget: number;
  readonly adjustedRate: number | null;
  /** The week's days still to record (`daysToRecord`), oldest first. */
  readonly daysToRecord: readonly DayCoverage[];
  /** Live expenses dated in the week, motorcycle purchases left out. */
  readonly expenses: number;
  readonly expensesByCategory: readonly ExpenseCategoryTotal[];
  /** Advances written off during the week. */
  readonly writtenOff: number;
  /** Shortfalls brought back during the week. */
  readonly collectedArrears: number;
  /** The operating result: takings less expenses, less write-offs, plus shortfalls brought back. */
  readonly net: number;
  /** What the week's full days put into the maintenance fund. */
  readonly maintenanceSetAside: number;
  /**
   * As the books stood at the end of `to`: the cash the manager pastes into
   * the Friday message, and the same two figures the month's statement shows.
   */
  readonly cash: AccountBalances;
  /** The same days a week earlier, or null when nothing was recorded then. */
  readonly previous: WeekComparison | null;
}

/**
 * What the takings of a period put into the maintenance fund.
 *
 * Read from the share frozen on each row rather than recomputed from today's
 * terms: the split was decided the day the money was handed over, and a share
 * raised since must not rewrite what an earlier week set aside.
 */
export async function maintenanceSetAside(from: BusinessDay, to: BusinessDay): Promise<number> {
  const result = await prisma.revenue.aggregate({
    where: { voidedAt: null, date: dayRange(from, to) },
    _sum: { maintenanceShare: true },
  });
  return result._sum.maintenanceShare ?? 0;
}

/** The expense breakdown of a period without the motorcycle purchases, and their sum. */
export async function operatingExpenses(
  from: BusinessDay,
  to: BusinessDay,
): Promise<{ readonly total: number; readonly byCategory: ExpenseCategoryTotal[] }> {
  const byCategory = (await expenseTotalsByCategory(from, to)).filter((row) =>
    isOperatingCategory(row.category),
  );
  return { total: byCategory.reduce((sum, row) => sum + row.total, 0), byCategory };
}

/**
 * The week containing `start`, read up to `today`.
 *
 * A week asked for ahead of the fleet's calendar has nothing in it and comes
 * back empty rather than refused: the screen clamps what it asks for, and a
 * link shared on a Friday still opens on the Monday after.
 */
export async function weekStatement(
  start: BusinessDay,
  today: BusinessDay,
): Promise<WeekStatement> {
  const from = startOfWeek(start);
  const sunday = endOfWeek(start);
  const to = sunday < today ? sunday : today;

  const [
    { report, calendar },
    takings,
    riders,
    costs,
    setAside,
    cash,
    before,
    writtenOff,
    arrears,
    toRecord,
  ] = await Promise.all([
    performanceWithCalendar(from, to),
    takingsDetail(from, to),
    ridersOn(to),
    operatingExpenses(from, to),
    maintenanceSetAside(from, to),
    accountBalances(to),
    periodFigures(addDays(from, -7), addDays(to, -7)),
    writtenOffAdvances(from, to),
    collectedArrears(from, to),
    daysToRecord(from, to),
  ]);

  // Indexed here rather than through the domain's `indexRevenues`, which
  // drops the id the cells link with.
  const byMotorcycle = new Map<string, Map<BusinessDay, TakingsDay>>();
  for (const revenue of takings) {
    let days = byMotorcycle.get(revenue.motorcycleId);
    if (!days) {
      days = new Map();
      byMotorcycle.set(revenue.motorcycleId, days);
    }
    days.set(revenue.day, revenue);
  }
  const recordedOn = new Set(takings.map((revenue) => revenue.day));
  const days = daysBetween(from, sunday).filter(
    (day) => dayKindOn(calendar, day) === DayKind.DUE || recordedOn.has(day),
  );

  const rows: WeekMotorcycle[] = report.perMotorcycle
    .filter(
      ({ motorcycle, performance }) =>
        performance.operableDays > 0 || byMotorcycle.has(motorcycle.id),
    )
    .map(({ motorcycle, make, performance }) => {
      const recorded = byMotorcycle.get(motorcycle.id);
      const rider = riders.get(motorcycle.id);
      const cells: WeekDay[] = days.map((day) => {
        const revenue = recorded?.get(day);
        if (revenue) {
          return {
            day,
            state: revenue.amount > 0 ? "RECORDED" : "NONE",
            amount: revenue.amount,
            reason: revenue.reason,
            standDown: null,
            revenueId: revenue.id,
            maintenanceShare: revenue.maintenanceShare,
          };
        }
        const expectation = expectationOf(calendar, motorcycle.id, day);
        const blank = {
          day,
          amount: 0,
          reason: null,
          standDown: null,
          revenueId: null,
          maintenanceShare: 0,
        };
        if (expectation.kind === "STOOD_DOWN") {
          return { ...blank, state: "STOOD_DOWN", standDown: expectation.reason };
        }
        if (day > to && expectation.kind !== "OUT_OF_SERVICE") return { ...blank, state: "AHEAD" };
        const state: WeekDayState =
          expectation.kind === "DUE"
            ? "MISSING"
            : expectation.kind === "NO_DRIVER"
              ? "NO_DRIVER"
              : "NOT_IN_SERVICE";
        return { ...blank, state };
      });
      return {
        motorcycle: { id: motorcycle.id, number: motorcycle.number, make },
        rider: rider ? { id: rider.driverId, name: rider.driverName } : null,
        days: cells,
        total: performance.actual,
        daysWorked: performance.daysWorked,
        operableDays: performance.operableDays,
        adjustedTarget: performance.adjustedTarget,
        adjustedRate: performance.adjustedRate,
      };
    });

  const { overall } = report;
  return {
    from,
    to,
    days,
    rows,
    dayTotals: days.map((_, index) =>
      rows.reduce((sum, row) => sum + (row.days[index]?.amount ?? 0), 0),
    ),
    actual: overall.actual,
    adjustedTarget: overall.adjustedTarget,
    adjustedRate: overall.adjustedRate,
    daysToRecord: toRecord,
    expenses: costs.total,
    expensesByCategory: costs.byCategory,
    writtenOff,
    collectedArrears: arrears,
    net: operatingResult(overall.actual, costs.total, writtenOff, arrears),
    maintenanceSetAside: setAside,
    cash,
    previous:
      before.revenue === 0 &&
      before.expenses === 0 &&
      before.writtenOff === 0 &&
      before.collectedArrears === 0
        ? null
        : { actual: before.revenue, expenses: before.expenses, net: before.result },
  };
}
