/**
 * Counting one account: what was in the drawer against what the books said.
 *
 * The gap is counted minus the books. A drawer that matches posts nothing; a
 * drawer that does not is an adjustment of that gap, and the count says why.
 * The rule is the same one the form, the writer and the database apply.
 */

import type { RuleBreach } from "./errors";

/** What the drawer held beyond the books: positive is a surplus, negative a shortfall. */
export function cashCountVariance(counted: number, bookBalance: number): number {
  return counted - bookBalance;
}

/**
 * What a count breaks.
 *
 * A matching count needs no explanation. One that moves the books does: the
 * adjustment it posts would otherwise be a figure with no reason, which is
 * the one shape a manual adjustment is already refused for.
 */
export function cashCountBreaches(count: {
  readonly counted: number;
  readonly bookBalance: number;
  readonly note: string | null;
}): readonly RuleBreach[] {
  if (cashCountVariance(count.counted, count.bookBalance) === 0) return [];
  if (count.note !== null && count.note.trim() !== "") return [];
  return [
    {
      field: "note",
      messageKey: "validation.cashCountReason",
      message: "A count that does not match the books says why",
      params: { field: "note" },
    },
  ];
}
