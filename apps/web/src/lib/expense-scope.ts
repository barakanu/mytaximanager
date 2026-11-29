import { ExpenseCategory, membersOf } from "@mtm/domain";
import { firstParam, idParam, readSearchTerm, type SearchValue } from "./search-params";

/**
 * The expenses screen's filters, as they travel in a URL.
 *
 * `?category=REPAIR`, `?motorcycle=<id>` and `?q=<words>` narrow the list, its
 * total, the other breakdown and the export alike; `?motorcycle=general` asks
 * for the costs attached to no motorcycle. Anything else is ignored rather than
 * refused: a mistyped filter shows every expense, not an error page.
 *
 * The search belongs here with the other two because a file that holds more
 * rows than the screen it was taken from is a figure nobody can check.
 */

export const GENERAL_COSTS = "general";

export interface ExpenseScopeParams {
  readonly category?: ExpenseCategory;
  /** A motorcycle's id, or null for general costs. */
  readonly motorcycleId?: string | null;
  /** Words matched against the description and the supplier, on the server. */
  readonly q?: string;
}

export function readExpenseScope(params: {
  category?: SearchValue;
  motorcycle?: SearchValue;
  q?: SearchValue;
}): ExpenseScopeParams {
  const category = firstParam(params.category);
  const motorcycleId = idParam(params.motorcycle);
  const q = readSearchTerm(params.q);
  return {
    ...(category && (membersOf(ExpenseCategory) as string[]).includes(category)
      ? { category: category as ExpenseCategory }
      : {}),
    ...(firstParam(params.motorcycle) === GENERAL_COSTS
      ? { motorcycleId: null }
      : motorcycleId
        ? { motorcycleId }
        : {}),
    ...(q ? { q } : {}),
  };
}

/** The scope as search parameters, the way `readExpenseScope` reads it back. */
export function expenseScopeQuery(scope: ExpenseScopeParams): Record<string, string> {
  return {
    ...(scope.category ? { category: scope.category } : {}),
    ...(scope.motorcycleId === null
      ? { motorcycle: GENERAL_COSTS }
      : scope.motorcycleId
        ? { motorcycle: scope.motorcycleId }
        : {}),
    ...(scope.q ? { q: scope.q } : {}),
  };
}
