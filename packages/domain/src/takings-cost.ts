/**
 * A cost the driver paid out of the day's takings before handing the rest over.
 *
 * Fuel at a pump, a small repair on the road: the money never reached the
 * drawer, and it is still the fleet's cost. Recording only the notes in hand
 * makes a full day look short. Recording the gross as takings and, later, an
 * expense from the drawer posts cash that was never there, and the next count
 * invents a gap.
 *
 * The slip's figure is the notes in hand. The cost is named beside it. The
 * takings stored are the notes, less any repayment carved out of them, plus
 * the cost. The expense is paid from the account its category uses, in the
 * same write, so the two accounts move by exactly the notes.
 */

import { ExpenseCategory, type Account, defaultExpenseAccount, isOperatingCategory } from "./enums";
import type { RuleBreach } from "./errors";

/** A cost settled from a day's takings, before the rest was handed over. */
export interface TakingsCost {
  readonly category: ExpenseCategory;
  readonly amount: number;
  readonly description: string;
}

/**
 * Which account the cost leaves.
 *
 * The same default as any other cost of that category: the maintenance fund
 * for a repair, its parts or a service, the cash box for the rest. The slip
 * does not ask. The notes are one pile; the fund's share of a full day is
 * set aside from them afterwards, as it is on a day with no such cost.
 */
export function takingsCostAccount(category: ExpenseCategory): Account {
  return defaultExpenseAccount(category);
}

/**
 * Every rule a cost paid from the takings breaks, in the order they are refused.
 *
 * - It is money: above zero.
 * - It is a cost of running the fleet. A motorcycle purchase is capital, and
 *   an advance is a receivable: neither was paid at a pump out of the day's
 *   takings.
 * - It says what it was.
 * - It is part of what the day earned, never more: the notes in hand are what
 *   is left, and they cannot be negative.
 */
export function takingsCostBreaches(cost: {
  readonly category: ExpenseCategory;
  readonly amount: number;
  readonly description: string;
  /**
   * The takings the cost is part of — what the day earned. Absent until that
   * figure exists; the writer and the queue always have it.
   */
  readonly takings?: number;
}): RuleBreach[] {
  const breaches: RuleBreach[] = [];
  if (!(cost.amount > 0)) {
    breaches.push({
      field: "takingsCost",
      messageKey: "validation.amountPositive",
      message: "A cost paid from the takings is an amount above zero",
    });
  }
  if (cost.category === ExpenseCategory.DRIVER_ADVANCE || !isOperatingCategory(cost.category)) {
    breaches.push({
      field: "takingsCost",
      messageKey: "takingsCost.notAnOperatingCost",
      message: "A motorcycle purchase or an advance is not paid out of the day's takings",
    });
  }
  if (cost.description.trim() === "") {
    breaches.push({
      field: "takingsCost",
      messageKey: "common.requiredField",
      message: "A cost paid from the takings says what it was",
    });
  }
  if (cost.takings !== undefined && cost.amount > cost.takings) {
    breaches.push({
      field: "takingsCost",
      messageKey: "takingsCost.exceedsTakings",
      message: `A cost of ${cost.amount} is more than the ${cost.takings} the day earned`,
      params: { takings: cost.takings },
    });
  }
  return breaches;
}
