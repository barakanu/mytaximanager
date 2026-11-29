import { prisma } from "@mtm/database";
import {
  type BusinessDay,
  CAPITAL_EXPENSE_CATEGORIES,
  type Performance,
  computePerformance,
  daysBetween,
  expectationOf,
} from "@mtm/domain";
import { notFound } from "@mtm/domain/errors";
import { revenuesForPerformance } from "../documents/revenues";
import { fleetCalendar } from "../fleet/calendar";
import { dayRange } from "../shared/day-window";

/**
 * One motorcycle over a period, for its own page: what it brought in against
 * its target, how its days went, what it cost and what that leaves.
 *
 * The figures are the performance screen's, computed by the same rule over
 * the same periods for this motorcycle alone, so its page and its row on the
 * report cannot disagree. The days kept apart from the target — the driver's
 * own days — are counted by the one rule too (`expectationOf`), since no
 * performance figure counts them.
 *
 * What it leaves is its direct margin, the profitability screen's name and
 * definition: its takings less the operating costs attached to it once it
 * entered service. What it cost before that is its launch, listed apart.
 */
export interface MotorcycleFigures {
  readonly performance: Performance;
  /** Days of the week in force that were the driver's own: nothing owed. */
  readonly driverDays: number;
  /** Operating costs attached to it and dated from its first day in service. */
  readonly expenses: number;
  /** Operating costs attached to it and dated before it entered service. */
  readonly launchCosts: number;
  /** Takings less `expenses`. */
  readonly directMargin: number;
}

export async function motorcycleFigures(
  motorcycleId: string,
  from: BusinessDay,
  to: BusinessDay,
): Promise<MotorcycleFigures> {
  const motorcycle = await prisma.motorcycle.findUnique({
    where: { id: motorcycleId },
    select: { id: true, number: true, enteredServiceOn: true },
  });
  if (!motorcycle) throw notFound("motorcycle.one");

  const [revenues, calendar, costs] = await Promise.all([
    revenuesForPerformance(from, to),
    fleetCalendar(from, to),
    prisma.expense.findMany({
      where: {
        motorcycleId,
        voidedAt: null,
        category: { notIn: [...CAPITAL_EXPENSE_CATEGORIES] },
        date: dayRange(from, to),
      },
      select: { date: true, amount: true },
    }),
  ]);

  const own = revenues.filter((revenue) => revenue.motorcycleId === motorcycleId);
  const performance = computePerformance(
    [{ id: motorcycle.id, number: motorcycle.number }],
    own,
    from,
    to,
    calendar,
  );
  const driverDays = daysBetween(from, to).filter(
    (day) => expectationOf(calendar, motorcycleId, day).kind === "DRIVER",
  ).length;

  const servedFrom = motorcycle.enteredServiceOn;
  let expenses = 0;
  let launchCosts = 0;
  for (const cost of costs) {
    if (servedFrom !== null && cost.date >= servedFrom) expenses += cost.amount;
    else launchCosts += cost.amount;
  }

  return {
    performance,
    driverDays,
    expenses,
    launchCosts,
    directMargin: performance.actual - expenses,
  };
}
