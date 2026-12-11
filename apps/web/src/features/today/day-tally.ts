import type { DayRow } from "./day-row";
import type { CardState } from "./use-day-entries";

/** What the day's summary says: what came in, against what, and what is left. */
export interface DayTally {
  /** The takings of every card that is no longer open, the server's or this device's. */
  readonly collected: number;
  /** The daily target of every motorcycle the day makes due, added. */
  readonly target: number;
  /** Due motorcycles still waiting for an entry. */
  readonly remaining: number;
  /** The motorcycles the day makes due. */
  readonly total: number;
}

/**
 * The day's total, counted from the cards rather than on the server: an entry
 * that has not left the device yet is still in the figure, because a manager
 * standing offline needs the day's total to include what they have just
 * typed. It stays here, beside the cards, for that reason — the server has not
 * seen those entries.
 *
 * Only a day that is due (`DUE`) counts towards the target and the entries
 * still to make: a motorcycle at the garage, on the driver's day or with
 * nobody on duty is owed no entry, as the evening reminder and the reports
 * read it. What any of them brought in is still counted as collected.
 */
export function dayTally(
  rows: readonly DayRow[],
  states: ReadonlyMap<string, CardState>,
): DayTally {
  let collected = 0;
  let target = 0;
  let remaining = 0;
  let total = 0;
  for (const row of rows) {
    const state = states.get(row.motorcycleId);
    const open = !state || state.kind === "open";
    if (!open) collected += state.entry.amount;
    if (row.owed.kind !== "DUE") continue;
    total += 1;
    target += row.dailyTarget;
    if (open) remaining += 1;
  }
  return { collected, target, remaining, total };
}
