/**
 * Per-motorcycle profitability and overall return on capital.
 *
 * The question asked from day one — what it costs to get a motorcycle on the
 * road — has a natural sequel: how long did that motorcycle take to pay its
 * launch back, and which one in the fleet is costing too much?
 *
 * The boundary between investment and operating cost is drawn where it can be
 * verified line by line:
 *
 *   — everything spent **before a motorcycle enters service** (purchase price,
 *     registration, plate, initial insurance, helmets, vest, first tank) is its
 *     **launch investment**;
 *   — everything spent **afterwards** is an **operating cost**.
 *
 * Break-even is reached on the day cumulative revenue, net of operating costs,
 * first covers the launch investment.
 */

import { weeksCovered } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import { percentageOf } from "./money/ratio";

interface MotorcycleForProfitability {
  readonly id: string;
  readonly number: number;
  readonly make: string;
  readonly purchasePrice: number;
  readonly enteredServiceOn: BusinessDay | null;
  /** The day it left the fleet — sold or written off — if it has. */
  readonly leftServiceOn?: BusinessDay | null;
  /** What it had paid back before the books' first day, as the manager said. */
  readonly recoveredBeforeBooks?: number;
}

interface MotorcycleCashflow {
  readonly day: BusinessDay;
  readonly amount: number;
}

export interface MotorcycleProfitability {
  readonly motorcycle: MotorcycleForProfitability;
  /** Purchase price plus everything spent before entering service. */
  readonly launchInvestment: number;
  readonly cumulativeRevenue: number;
  readonly operatingCosts: number;
  /** Revenue less operating costs: what the motorcycle actually generated. */
  readonly operatingResult: number;
  /** What it was sold for, once sold; capital back, not operating result. */
  readonly saleProceeds: number;
  /**
   * What it had paid back before the books' first day, counted only for a
   * motorcycle already on the road then: the books hold none of it.
   */
  readonly recoveredBeforeBooks: number;
  /**
   * Everything it returned — what it paid back before the books, operating
   * result and sale price — less its launch investment. The figure a sold
   * motorcycle ends on.
   */
  readonly netResult: number;
  /** Positive while the launch is not yet paid back. */
  readonly remainingToRecover: number;
  readonly hasRecovered: boolean;
  /**
   * First day cumulative net earnings covered the launch investment; null
   * while they have not, or when it was paid back before the books.
   */
  readonly recoveredOn: BusinessDay | null;
  /** Share of the launch investment already recovered, as a percentage. */
  readonly recoveryRate: number | null;
  /** Weekly average of the operating result over the weeks it was on the road. */
  readonly weeklyPace: number | null;
  /**
   * Projection at the observed pace. `null` once recovered, if the pace is not
   * positive, or once the motorcycle has left the fleet and earns nothing more.
   */
  readonly estimatedWeeksLeft: number | null;
  /** Left the fleet on or before the day reported on. */
  readonly hasLeftService: boolean;
}

interface TimelineEvent {
  readonly day: BusinessDay;
  readonly amount: number;
  /** Costs settle before revenue on the same day; see `breakEvenDay`. */
  readonly rank: 0 | 1;
}

/**
 * The first day the running net total — what was paid back before the books,
 * then revenue and a sale in, operating costs out — covers the launch
 * investment, or `null` while it has not. Paid back before the books, it has
 * no day the books can name.
 *
 * On an equal date, costs are applied before revenue, so break-even is never
 * announced a day too early and the result does not depend on entry order.
 */
function breakEvenDay(
  launchInvestment: number,
  recoveredBeforeBooks: number,
  operatingCosts: readonly MotorcycleCashflow[],
  revenues: readonly MotorcycleCashflow[],
  sale: MotorcycleCashflow | null,
): BusinessDay | null {
  if (launchInvestment <= 0 || recoveredBeforeBooks >= launchInvestment) return null;
  const timeline: TimelineEvent[] = [
    ...operatingCosts.map((cost) => ({ day: cost.day, amount: -cost.amount, rank: 0 as const })),
    ...revenues.map((revenue) => ({ day: revenue.day, amount: revenue.amount, rank: 1 as const })),
    ...(sale ? [{ day: sale.day, amount: sale.amount, rank: 1 as const }] : []),
  ].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.rank - b.rank));

  let running = recoveredBeforeBooks;
  for (const event of timeline) {
    running += event.amount;
    if (running >= launchInvestment) return event.day;
  }
  return null;
}

/**
 * Computes a motorcycle's profitability.
 *
 * `revenues` and `costs` must contain live rows attached to this motorcycle
 * only. Costs not attributable to a motorcycle (general overheads) are
 * deliberately excluded: spreading them arbitrarily would make comparisons
 * between motorcycles misleading.
 *
 * `sale` is the live sale of a motorcycle that left the fleet, if any. Its
 * price counts towards paying the launch back — a motorcycle sold for more than
 * it still owed has recovered on the day of the sale — and never towards the
 * operating result or the weekly pace.
 *
 * `booksStartOn` is the books' first day. A motorcycle already on the road
 * when the fleet opened its books earned nothing the books hold before it, so
 * its pace is measured from that day: from its own first day on the road, it
 * would be the books' weeks spread over months they never saw. What it had
 * paid back by then, as the manager said, counts towards its launch; for a
 * motorcycle put on the road within the books it is nothing, whatever is
 * stored, since the books hold all it earned.
 */
export function computeMotorcycleProfitability(
  motorcycle: MotorcycleForProfitability,
  revenues: readonly MotorcycleCashflow[],
  costs: readonly MotorcycleCashflow[],
  asOf: BusinessDay,
  sale: MotorcycleCashflow | null = null,
  booksStartOn: BusinessDay | null = null,
): MotorcycleProfitability {
  const enteredServiceOn = motorcycle.enteredServiceOn;

  let launchCosts = 0;
  const operatingCostEvents: MotorcycleCashflow[] = [];
  for (const cost of costs) {
    if (enteredServiceOn === null || cost.day < enteredServiceOn) {
      launchCosts += cost.amount;
    } else {
      operatingCostEvents.push(cost);
    }
  }

  const launchInvestment = motorcycle.purchasePrice + launchCosts;
  const onTheRoadBeforeTheBooks =
    enteredServiceOn !== null && booksStartOn !== null && enteredServiceOn < booksStartOn;
  const recoveredBeforeBooks = onTheRoadBeforeTheBooks ? (motorcycle.recoveredBeforeBooks ?? 0) : 0;
  const cumulativeRevenue = revenues.reduce((total, item) => total + item.amount, 0);
  const operatingCosts = operatingCostEvents.reduce((total, item) => total + item.amount, 0);
  const operatingResult = cumulativeRevenue - operatingCosts;
  const saleProceeds = sale?.amount ?? 0;
  const returned = recoveredBeforeBooks + operatingResult + saleProceeds;
  const remainingToRecover = Math.max(0, launchInvestment - returned);
  const hasRecovered = launchInvestment > 0 && returned >= launchInvestment;

  const leftServiceOn = motorcycle.leftServiceOn ?? null;
  const hasLeftService = leftServiceOn !== null && leftServiceOn <= asOf;
  // A motorcycle sold in March has no pace in September: measured to the day
  // reported on, its weeks would keep growing and its pace keep shrinking.
  const weeklyPace = computeWeeklyPace(
    operatingResult,
    onTheRoadBeforeTheBooks ? booksStartOn : enteredServiceOn,
    hasLeftService ? leftServiceOn : asOf,
  );

  const estimatedWeeksLeft =
    hasRecovered || hasLeftService || weeklyPace === null || weeklyPace <= 0
      ? null
      : Math.ceil(remainingToRecover / weeklyPace);

  return {
    motorcycle,
    launchInvestment,
    cumulativeRevenue,
    operatingCosts,
    operatingResult,
    saleProceeds,
    recoveredBeforeBooks,
    netResult: returned - launchInvestment,
    remainingToRecover,
    hasRecovered,
    recoveredOn: breakEvenDay(
      launchInvestment,
      recoveredBeforeBooks,
      operatingCostEvents,
      revenues,
      sale,
    ),
    recoveryRate:
      launchInvestment > 0 ? Math.min(100, percentageOf(returned, launchInvestment) ?? 0) : null,
    weeklyPace,
    estimatedWeeksLeft,
    hasLeftService,
  };
}

function computeWeeklyPace(
  result: number,
  countedFrom: BusinessDay | null,
  asOf: BusinessDay,
): number | null {
  if (countedFrom === null || countedFrom > asOf) return null;
  // The first day counted and the last were both on the road.
  const weeks = weeksCovered(countedFrom, asOf);
  if (weeks < 1) return null;
  return Math.round(result / weeks);
}

/** How much of everything put into launches has come back, fleet-wide. */
export interface FleetRecovery {
  /** Every launch investment, added up. */
  readonly investment: number;
  /** What those launches have earned back so far. */
  readonly recovered: number;
  /** The second as a share of the first. */
  readonly rate: number | null;
  /** Motorcycles that have paid for themselves. */
  readonly recoveredCount: number;
}

/**
 * The fleet's one answer on paying for itself, summed from each motorcycle's.
 *
 * What a launch has earned back is its investment less what it still has to
 * recover — clamped at nothing owed, and a machine that has cost more than it
 * brought in has earned back nothing, never a negative sum. The rate divides
 * the two sums, so a fleet of one paid-off scooter and one new truck reads as
 * the truck's share, not as "half the fleet recovered": that is the count.
 */
export function fleetRecovery(report: readonly MotorcycleProfitability[]): FleetRecovery {
  const investment = report.reduce((sum, entry) => sum + entry.launchInvestment, 0);
  const recovered = report.reduce(
    (sum, entry) => sum + Math.max(0, entry.launchInvestment - entry.remainingToRecover),
    0,
  );
  return {
    investment,
    recovered,
    rate: percentageOf(recovered, investment),
    recoveredCount: report.filter((entry) => entry.hasRecovered).length,
  };
}
