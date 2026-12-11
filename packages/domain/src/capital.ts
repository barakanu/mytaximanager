/**
 * The fleet's overview figures: the operating result said once, what the
 * partners put in and took out against what the fleet holds, and each
 * partner's position — the whole fleet, where a motorcycle's profitability
 * reads one machine's launch against what it brought back.
 */

import { percentageOf } from "./money/ratio";

/**
 * The operating result, said once: takings, less the operating expenses
 * (motorcycle purchases left out, being capital), less the advances written
 * off, plus the shortfalls a driver brought back in the period. Every screen
 * that says "résultat" reads this sum over its own days — the dashboard's
 * period, the week, the month, and the capital screen since the first day.
 * A motorcycle's own figure is its direct margin, which leaves out what no
 * motorcycle carries and the shortfalls brought back.
 */
export function operatingResult(
  revenue: number,
  expenses: number,
  writtenOff: number,
  arrearsCollected = 0,
): number {
  return revenue - expenses - writtenOff + arrearsCollected;
}

export interface CapitalSummary {
  /** Capital sent in by the partners. */
  readonly contributedCapital: number;
  /** Money paid out to the partners since. */
  readonly distributedCapital: number;
  /** Purchase price of the motorcycles still owned. */
  readonly fleetValue: number;
  readonly cumulativeRevenue: number;
  readonly cumulativeExpenses: number;
  /** Cash available across both accounts. */
  readonly cashOnHand: number;
  /** Supplier balances still owed — liabilities. */
  readonly outstandingDebts: number;
  /** Driver advances still outstanding — receivables, not liabilities. */
  readonly outstandingAdvances: number;
  /** Advances written off since inception: lost, though no cash moved. */
  readonly writtenOffAdvances: number;
  /**
   * Shortfalls brought back since inception. Already in `operatingResult`.
   * Not an asset of their own: the cash is in `cashOnHand`.
   */
  readonly collectedArrears: number;
  /**
   * What operations have generated since inception, excluding contributions
   * and the purchase of motorcycles — capital spent, already counted in the
   * fleet's value — and less the advances written off. The only measure that
   * says whether the business creates value on its own.
   */
  readonly operatingResult: number;
  /**
   * What the partners hold: cash plus fleet plus advances receivable, less
   * supplier debts.
   */
  readonly netWorth: number;
  /**
   * What the partners hold plus what they have already been paid, against the
   * capital put in. A payout moves value to the partners; it does not lose it.
   * 112 means they hold and were paid 112 for every 100 put in.
   */
  readonly returnRate: number | null;
  /**
   * The same comparison read as a change: +12 for 112, −8 for 92. What a reader
   * means by "the return" — a rate of 112 % reads as a gain of 112 %.
   */
  readonly gainRate: number | null;
}

export function computeCapitalSummary(input: {
  contributedCapital: number;
  distributedCapital: number;
  fleetValue: number;
  cumulativeRevenue: number;
  cumulativeExpenses: number;
  cashOnHand: number;
  outstandingDebts: number;
  outstandingAdvances: number;
  writtenOffAdvances: number;
  collectedArrears?: number;
}): CapitalSummary {
  const collectedArrears = input.collectedArrears ?? 0;
  const result = operatingResult(
    input.cumulativeRevenue,
    input.cumulativeExpenses,
    input.writtenOffAdvances,
    collectedArrears,
  );
  // An advance is money that left the box and is owed back. Treating it as a
  // liability (the old formula) shrank net worth the moment cash was handed over.
  const netWorth =
    input.cashOnHand + input.fleetValue + input.outstandingAdvances - input.outstandingDebts;
  const returned = netWorth + input.distributedCapital;
  return {
    ...input,
    collectedArrears,
    operatingResult: result,
    netWorth,
    returnRate:
      input.contributedCapital > 0 ? percentageOf(returned, input.contributedCapital) : null,
    gainRate:
      input.contributedCapital > 0
        ? percentageOf(returned - input.contributedCapital, input.contributedCapital)
        : null,
  };
}

interface PartnerPosition {
  /** What this partner put in. */
  readonly contributed: number;
  /** Their share of all the capital put in, as a percentage. */
  readonly share: number | null;
  /** What has been paid out to them. */
  readonly paidOut: number;
  /**
   * Their share of what the partners hold today, in minor units: the net worth
   * in proportion to what each put in.
   */
  readonly netWorthShare: number;
}

/**
 * One partner's position in the capital: what they put in, what share of the
 * whole that is, what they have been paid, and what their share of today's net
 * worth comes to.
 *
 * Shares follow contributions. A partnership agreement that splits otherwise is
 * not something this ledger knows about, and it says so by not guessing.
 */
export function partnerPosition(input: {
  contributed: number;
  totalContributed: number;
  paidOut: number;
  netWorth: number;
}): PartnerPosition {
  const fraction = input.totalContributed > 0 ? input.contributed / input.totalContributed : 0;
  return {
    contributed: input.contributed,
    share: percentageOf(input.contributed, input.totalContributed),
    paidOut: input.paidOut,
    netWorthShare: Math.round(input.netWorth * fraction),
  };
}

/**
 * Which way the capital's return went: `GAIN` above what was put in, `LOSS`
 * below it, `NONE` when it is exactly even or there is nothing yet to compare
 * (no capital in). Read off `CapitalSummary.gainRate`, beside the partner's
 * share of it, so the screen and any later report colour a return alike.
 */
export function returnDirection(gainRate: number | null): "GAIN" | "LOSS" | "NONE" {
  if (gainRate === null || gainRate === 0) return "NONE";
  return gainRate > 0 ? "GAIN" : "LOSS";
}
