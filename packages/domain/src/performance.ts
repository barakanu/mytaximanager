/**
 * The gap between what the fleet should have produced and what it did.
 *
 * Everyone knows the daily target, but the target alone says nothing about why
 * a week fell short. A fleet's week at target is a figure its manager knows by
 * heart; in practice it brings in noticeably less. Knowing *why* is what makes
 * it possible to decide where to act.
 *
 * Three figures, not two:
 *
 *   — the **gross target**: every day that owed the target (`owesTarget`), at
 *     the target in force that day. The fleet's maximum capacity.
 *   — the **adjusted target**: the gross target minus deliberate stand-downs
 *     (a motorcycle declared off the road, maintenance, public holiday, day
 *     granted to the driver). What the fleet could reasonably have produced
 *     given the operating choices made.
 *   — the **actual** amount collected.
 *
 * Without the adjusted target, a maintenance day — a good decision — would read
 * as underperformance, and the achievement rate would mean nothing.
 */

import { ShortfallReason, type RevenueType } from "./enums";
import {
  type Calendar,
  type Expectation,
  type StandDownReason,
  expectationOf,
  owesTarget,
} from "./expectation";
import { isPlannedStandDown } from "./revenue";
import { calendarBetween } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";
import { percentageOf } from "./money/ratio";

/**
 * A motorcycle as the performance view names it. What it owed each day is the
 * calendar's to say (`expectationOf`): its service dates, stand-downs, rider
 * and terms are all periods there.
 */
export interface MotorcycleForPerformance {
  readonly id: string;
  readonly number: number;
}

export interface RevenueForPerformance {
  readonly motorcycleId: string;
  readonly day: BusinessDay;
  readonly amount: number;
  readonly type: RevenueType;
  readonly reason: ShortfallReason | null;
  /**
   * The daily target frozen on the row when it was recorded. A day is judged
   * against what was asked of it then: raising a target must not turn last
   * month's full days into shortfalls with no reason attached.
   */
  readonly target: number;
}

/**
 * Why a day was stood down on purpose: a reason typed on a day's entry
 * (maintenance, a public holiday, a day granted), or the reason of the
 * stand-down the motorcycle was declared in. Maintenance means the same
 * whichever way it was said, and is counted once.
 */
export type PlannedStandDownReason = ShortfallReason | StandDownReason;

interface LossByReason<Reason extends string> {
  readonly reason: Reason;
  readonly days: number;
  readonly forgoneRevenue: number;
}

export interface Performance {
  readonly grossTarget: number;
  readonly adjustedTarget: number;
  readonly actual: number;
  /** Shortfall against the adjusted target. */
  readonly shortfall: number;
  readonly grossRate: number | null;
  readonly adjustedRate: number | null;

  /**
   * Days that owed the target (`owesTarget`), in motorcycle-days: one
   * motorcycle, one day. Every operable day is counted in exactly one of the
   * four that follow, so they add up to this — `daysWorked + daysLost +
   * plannedStandDownDays + unrecordedDays === operableDays`.
   */
  readonly operableDays: number;
  /** Operable days that brought something in, short of the target or not. */
  readonly daysWorked: number;
  /** Operable days stood down on purpose, whatever they collected. */
  readonly plannedStandDownDays: number;
  /** Operable days recorded with nothing in, for a reason that was a setback. */
  readonly daysLost: number;
  /**
   * Operable days with nothing recorded at all, when an entry was owed.
   *
   * Distinct from a day recorded as zero: this flags a gap in data entry, not
   * an idle motorcycle. Without the distinction, a poorly recorded week would
   * look like a catastrophic one. A day with no driver on duty is not one: it
   * is a loss that needed nobody to type it.
   */
  readonly unrecordedDays: number;
  /** Share of operable days that were actually recorded. */
  readonly completenessRate: number | null;

  /**
   * What was lost, by reason, largest first: the setbacks — rain, a breakdown,
   * an absent driver — and never the decisions, which are below.
   */
  readonly lossesByReason: readonly LossByReason<ShortfallReason>[];
  /**
   * The days stood down on purpose — a motorcycle declared off the road,
   * maintenance, a public holiday, a day granted to the driver — by reason,
   * with the takings each forwent. Kept
   * apart from the losses: a decision that was taken is not a loss that was
   * suffered, and a list headed "losses" that had maintenance at the top read
   * as a fleet that broke down when it was a fleet that was looked after.
   */
  readonly plannedStandDownsByReason: readonly LossByReason<PlannedStandDownReason>[];
}

/**
 * Live revenues indexed by motorcycle, then by day.
 *
 * At most one live revenue per pair, an invariant guaranteed by a partial
 * unique index in the database. Built once when the same revenues are read over
 * several ranges — every week of a year, every motorcycle — rather than once
 * per range, which made a year's report quadratic in its takings.
 */
interface RevenueIndex {
  readonly byMotorcycle: ReadonlyMap<string, ReadonlyMap<BusinessDay, RevenueForPerformance>>;
}

export function indexRevenues(revenues: readonly RevenueForPerformance[]): RevenueIndex {
  const byMotorcycle = new Map<string, Map<BusinessDay, RevenueForPerformance>>();
  for (const revenue of revenues) {
    let days = byMotorcycle.get(revenue.motorcycleId);
    if (!days) {
      days = new Map();
      byMotorcycle.set(revenue.motorcycleId, days);
    }
    days.set(revenue.day, revenue);
  }
  return { byMotorcycle };
}

function isRevenueIndex(
  revenues: readonly RevenueForPerformance[] | RevenueIndex,
): revenues is RevenueIndex {
  return "byMotorcycle" in revenues;
}

/**
 * What one motorcycle-day counts for.
 *
 * - `notExpected`: the day owed nothing (`owesTarget`): out of service, the
 *   driver's day, a rest day. No target; whatever it collected is still cash.
 * - `unrecorded`: an entry was owed, and nothing is entered.
 * - `plannedStandDown`, `worked`, `lost`: the day owed the target and is
 *   accounted for, each in exactly one of the three — by its entry, or,
 *   with none, by the period that answers for it: a stand-down the motorcycle
 *   was declared in, or no driver on duty.
 *
 * `shortfall` is what the day forwent and why, when it fell short and a reason
 * was given — or, for a planned stand-down, always, since it is counted by
 * its reason even when it forwent nothing.
 */
type DayVerdict =
  | { readonly counts: "notExpected"; readonly collected: number }
  | { readonly counts: "unrecorded"; readonly target: number }
  | {
      readonly counts: "plannedStandDown" | "worked" | "lost";
      readonly target: number;
      readonly collected: number;
      readonly shortfall: {
        readonly reason: PlannedStandDownReason;
        readonly forgone: number;
      } | null;
    };

/**
 * Judges one motorcycle-day.
 *
 * An entry always wins over what the day was inferred to be: a recorded day
 * is measured against the target frozen on its row, whatever period it fell
 * in — rows already written are never re-read as something else. With no
 * entry, the expectation answers, at the target in force that day.
 */
function classifyDay(
  expectation: Expectation,
  revenue: RevenueForPerformance | undefined,
): DayVerdict {
  // Cash collected on a day that owed nothing.
  if (!owesTarget(expectation)) return { counts: "notExpected", collected: revenue?.amount ?? 0 };
  // Of the kinds that owe the target, `owesTarget` is the one judge.
  if (!revenue) return unentered(expectation as OwingExpectation);

  const { target, amount: collected, reason } = revenue;
  if (isPlannedStandDown(reason)) {
    // One day, one count. A planned stand-down is a stand-down whatever it
    // collected: the decision took the day off the adjusted target, so it
    // cannot also be a day worked against that target — counted in both, a
    // motorcycle serviced in the morning and out in the afternoon made the
    // four counts add up to more days than the period had. Its takings are
    // still cash and count as collected; a stand-down that brought in more
    // than the target forwent nothing.
    return {
      counts: "plannedStandDown",
      target,
      collected,
      shortfall: { reason: reason as ShortfallReason, forgone: Math.max(0, target - collected) },
    };
  }

  // A day short of its target that brought something in was still worked.
  const worked = collected >= target || collected > 0;
  const short = collected < target && reason ? { reason, forgone: target - collected } : null;
  return { counts: worked ? "worked" : "lost", target, collected, shortfall: short };
}

/** A day that owes the target: due, with nobody on duty, or stood down. */
type OwingExpectation = Extract<Expectation, { kind: "DUE" | "NO_DRIVER" | "STOOD_DOWN" }>;

/**
 * A day that owed the target and has no entry: the period that answers for
 * it, or a gap in the record.
 */
function unentered(expectation: OwingExpectation): DayVerdict {
  switch (expectation.kind) {
    case "STOOD_DOWN":
      // Declared off the road: out of the adjusted target, under its reason.
      return {
        counts: "plannedStandDown",
        target: expectation.target,
        collected: 0,
        shortfall: { reason: expectation.reason, forgone: expectation.target },
      };
    case "NO_DRIVER":
      // Nobody on duty: a loss, whether or not anyone said so.
      return {
        counts: "lost",
        target: expectation.target,
        collected: 0,
        shortfall: { reason: ShortfallReason.NO_DRIVER, forgone: expectation.target },
      };
    case "DUE":
      // Owed and not entered: nothing establishes the motorcycle was idle.
      return { counts: "unrecorded", target: expectation.target };
  }
}

type Tally<Reason extends string> = Map<Reason, { days: number; forgoneRevenue: number }>;

/** The running sums of a period, as `classifyDay`'s verdicts are added in. */
interface Sums {
  grossTarget: number;
  adjustedTarget: number;
  actual: number;
  operableDays: number;
  daysWorked: number;
  plannedStandDownDays: number;
  daysLost: number;
  unrecordedDays: number;
  readonly losses: Tally<ShortfallReason>;
  readonly standDowns: Tally<PlannedStandDownReason>;
}

function addDay(sums: Sums, verdict: DayVerdict): void {
  if (verdict.counts === "notExpected") {
    sums.actual += verdict.collected;
    return;
  }
  sums.operableDays += 1;
  sums.grossTarget += verdict.target;
  if (verdict.counts === "unrecorded") {
    sums.adjustedTarget += verdict.target;
    sums.unrecordedDays += 1;
    return;
  }

  sums.actual += verdict.collected;
  if (verdict.counts === "plannedStandDown") {
    sums.plannedStandDownDays += 1;
  } else {
    sums.adjustedTarget += verdict.target;
    if (verdict.counts === "worked") sums.daysWorked += 1;
    else sums.daysLost += 1;
  }

  if (verdict.shortfall) {
    const into: Tally<PlannedStandDownReason> =
      verdict.counts === "plannedStandDown"
        ? sums.standDowns
        : (sums.losses as Tally<PlannedStandDownReason>);
    const current = into.get(verdict.shortfall.reason) ?? { days: 0, forgoneRevenue: 0 };
    current.days += 1;
    current.forgoneRevenue += verdict.shortfall.forgone;
    into.set(verdict.shortfall.reason, current);
  }
}

/** Reasons by what they forwent, largest first. */
function ranked<Reason extends string>(tally: Tally<Reason>): LossByReason<Reason>[] {
  return [...tally.entries()]
    .map(([reason, values]) => ({ reason, ...values }))
    .sort((a, b) => b.forgoneRevenue - a.forgoneRevenue || a.reason.localeCompare(b.reason));
}

/**
 * Computes performance for a set of motorcycles over a period.
 *
 * `revenues` must contain live rows only; filtering out voided rows is the
 * reading layer's job, not this calculation's. `calendar` holds the periods
 * the range spans; every motorcycle-day asks it what was owed
 * (`expectationOf`). Takings on a day that owed nothing — a driver who came
 * in on a Saturday — are real cash and count as collected, without adding a
 * target nobody set (`classifyDay`).
 */
export function computePerformance(
  motorcycles: readonly MotorcycleForPerformance[],
  revenues: readonly RevenueForPerformance[] | RevenueIndex,
  from: BusinessDay,
  to: BusinessDay,
  calendar: Calendar,
  days: readonly BusinessDay[] = calendarBetween(from, to).map((entry) => entry.day),
): Performance {
  const { byMotorcycle } = isRevenueIndex(revenues) ? revenues : indexRevenues(revenues);
  const sums: Sums = {
    grossTarget: 0,
    adjustedTarget: 0,
    actual: 0,
    operableDays: 0,
    daysWorked: 0,
    plannedStandDownDays: 0,
    daysLost: 0,
    unrecordedDays: 0,
    losses: new Map(),
    standDowns: new Map(),
  };

  for (const motorcycle of motorcycles) {
    const recorded = byMotorcycle.get(motorcycle.id);
    for (const day of days) {
      addDay(sums, classifyDay(expectationOf(calendar, motorcycle.id, day), recorded?.get(day)));
    }
  }

  const { grossTarget, adjustedTarget, actual, operableDays, unrecordedDays } = sums;
  return {
    grossTarget,
    adjustedTarget,
    actual,
    shortfall: adjustedTarget - actual,
    grossRate: percentageOf(actual, grossTarget),
    adjustedRate: percentageOf(actual, adjustedTarget),
    operableDays,
    daysWorked: sums.daysWorked,
    plannedStandDownDays: sums.plannedStandDownDays,
    daysLost: sums.daysLost,
    unrecordedDays,
    completenessRate: percentageOf(operableDays - unrecordedDays, operableDays),
    lossesByReason: ranked(sums.losses),
    plannedStandDownsByReason: ranked(sums.standDowns),
  };
}

/** Performance broken down per motorcycle, ordered by fleet number. */
export function performanceByMotorcycle<Motorcycle extends MotorcycleForPerformance>(
  motorcycles: readonly Motorcycle[],
  revenues: readonly RevenueForPerformance[] | RevenueIndex,
  from: BusinessDay,
  to: BusinessDay,
  calendar: Calendar,
): { motorcycle: Motorcycle; performance: Performance }[] {
  const index = isRevenueIndex(revenues) ? revenues : indexRevenues(revenues);
  const days = calendarBetween(from, to).map((entry) => entry.day);

  return [...motorcycles]
    .sort((a, b) => a.number - b.number)
    .map((motorcycle) => ({
      motorcycle,
      performance: computePerformance([motorcycle], index, from, to, calendar, days),
    }));
}
