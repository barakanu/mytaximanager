import type { Dataset } from "@mtm/services";

/**
 * Each file's name on its link, and on the activity journal's row for it.
 *
 * A table and nothing else, so the journal's titles read it without loading
 * the links' server component.
 */
export const EXPORT_LABEL_KEYS = {
  journal: "cashbook.exportJournal",
  revenues: "cashbook.exportRevenues",
  expenses: "cashbook.exportExpenses",
  contributions: "cashbook.exportContributions",
  debts: "cashbook.exportDebts",
  repayments: "cashbook.exportRepayments",
  sales: "cashbook.exportSales",
  payouts: "cashbook.exportPayouts",
} as const satisfies Record<Dataset, string>;
