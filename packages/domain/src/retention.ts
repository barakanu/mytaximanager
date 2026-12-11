/**
 * An advance collected out of the day's takings.
 *
 * A driver who owes an advance hands over the day's money and some more; the
 * manager types what was handed over, and carves out of it what pays the
 * advance back. The takings are what is left. One operation records both —
 * the revenue and the repayment, each its own record — or neither.
 *
 * The rules are stated once here: the day's slip files each breach beside the
 * retention's field, the queue's schema refuses on them, and the writer
 * refuses again on what only it can read (the advance itself).
 */

import { type Account, RevenueType } from "./enums";
import type { RuleBreach } from "./errors";

/** What is carved out of the takings, and the advance it pays back. */
export interface Retention {
  readonly debtId: string;
  readonly amount: number;
  /** Which of the two accounts receives the repayment. */
  readonly account: Account;
}

interface RetainedEntry {
  /** What the driver handed over, retention included. */
  readonly total: number;
  readonly type: RevenueType;
  readonly retention: number;
  /** What the advance still owes, when the caller knows it; the writer always does. */
  readonly outstanding?: number;
}

/**
 * Every rule a retention breaks, in the order they are refused.
 *
 * - A day without takings carries none: nothing was handed over to carve it
 *   out of, and a repayment made that day is its own record.
 * - It is money: above zero.
 * - It leaves takings: a retention of everything handed over is a repayment,
 *   not a day's takings, and a day with a figure of zero is a day without.
 * - It pays no more than the advance still owes.
 */
export function retentionBreaches(entry: RetainedEntry): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  if (entry.type === RevenueType.NONE) {
    breaches.push({
      field: "retention",
      messageKey: "retention.needsTakings",
      message: "A day without takings carries no repayment",
    });
    return breaches;
  }
  if (entry.retention <= 0) {
    breaches.push({
      field: "retention",
      messageKey: "validation.amountPositive",
      message: "A repayment is an amount above zero",
    });
  } else if (entry.retention >= entry.total) {
    breaches.push({
      field: "retention",
      messageKey: "retention.exceedsTakings",
      message: `A repayment of ${entry.retention} leaves nothing of the ${entry.total} handed over`,
    });
  }
  if (entry.outstanding !== undefined && entry.retention > entry.outstanding) {
    breaches.push({
      field: "retention",
      messageKey: "retention.exceedsOutstanding",
      message: `A repayment of ${entry.retention} exceeds the ${entry.outstanding} still owed`,
      params: { outstanding: entry.outstanding },
    });
  }
  return breaches;
}

/**
 * What the slip proposes to carve out, before anyone types: what came in above
 * the day's target, up to what the advance still owes. A driver who hands over
 * the target and no more is not asked to repay out of it — that would make the
 * day short — so nothing is proposed then.
 */
export function suggestedRetention(
  total: number,
  dailyTarget: number,
  outstanding: number,
): number {
  return Math.max(0, Math.min(total - dailyTarget, outstanding));
}
