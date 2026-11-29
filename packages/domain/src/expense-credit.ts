/**
 * A cost that has not yet left the drawer.
 *
 * Buying parts or a repair at the garage often means the bill is dated today
 * and paid later. Recording only a supplier debt would leave the motorcycle's
 * costs and the period's result untouched; recording only an expense would
 * take cash that is still in the box. The form names the cost and that it is
 * owed: one write stores the expense (so the result and the motorcycle see
 * it) and a supplier debt (so capital does), and posts nothing until the
 * debt is repaid.
 *
 * A motorcycle purchase stays on the fleet card, with a supplier debt for
 * what is still owed: that is capital, not an operating cost on credit.
 */

import { ExpenseCategory } from "./enums";
import type { RuleBreach } from "./errors";

/** What a form sends when the cost is not paid from an account today. */
export interface CreditExpense {
  readonly onCredit: boolean;
  readonly category: ExpenseCategory;
  readonly supplier?: string | null;
}

/**
 * Every rule a cost on credit breaks, in the order they are refused.
 *
 * - It names who is owed: a liability with no party is not a supplier debt.
 * - It is not a motorcycle purchase: that is recorded on the fleet, and the
 *   balance still owed is a supplier debt of its own.
 */
export function expenseCreditBreaches(expense: CreditExpense): RuleBreach[] {
  if (!expense.onCredit) return [];
  const breaches: RuleBreach[] = [];
  if (!expense.supplier?.trim()) {
    breaches.push({
      field: "supplier",
      messageKey: "expense.onCreditNeedsSupplier",
      message: "A cost on credit names the supplier it is owed to",
    });
  }
  if (expense.category === ExpenseCategory.ACQUISITION) {
    breaches.push({
      field: "category",
      messageKey: "expense.acquisitionOnCredit",
      message:
        "A motorcycle purchase is recorded on the fleet, with a supplier debt for what is still owed",
    });
  }
  return breaches;
}

/**
 * What completing the wording of a stored cost breaks.
 *
 * The supplier of a cost on credit is who its debt is owed to, and the debt
 * keeps that name as a fact. Another name typed on the expense alone would
 * leave the debt, the debts list and the reminder of its due date with the
 * old one. Naming another supplier is a correction, which voids the debt and
 * opens the right one; the description stays free.
 */
export function creditWordingBreaches(
  stored: { readonly onCredit: boolean; readonly supplier: string | null },
  supplier: string | null,
): RuleBreach[] {
  if (!stored.onCredit || supplier === stored.supplier) return [];
  return [
    {
      field: "supplier",
      messageKey: "expense.onCreditKeepsSupplier",
      message: "The supplier of a cost on credit is who its debt is owed to",
      params: { field: "supplier" },
    },
  ];
}
