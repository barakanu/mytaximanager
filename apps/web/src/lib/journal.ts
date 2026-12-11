/**
 * Reading the journal as movements rather than as legs.
 *
 * One thing that happened often writes two rows: a full day's takings splits
 * between the cash box and the maintenance fund, and a transfer takes money out
 * of one account and puts it into the other. Both rows belong in the journal —
 * that is what an account-by-account cash book is — but a list headed "what
 * happened recently" that shows the same day's takings twice is answering a
 * different question from the one it asks.
 *
 * What ties two legs together is already recorded: a transfer's legs share a
 * `groupId`, and every other multi-leg write shares the record it came from.
 * A reversal keeps its original's source links, so it would otherwise be folded
 * into the very entry it cancels — which is why it is keyed apart.
 */

import { type BusinessDay, type MovementSize, movementSize } from "@mtm/domain";

export interface JournalLeg {
  readonly id: string;
  readonly groupId: string | null;
  readonly amount: number;
  readonly reversesId?: string | null;
  readonly revenue?: { readonly id: string } | null;
  readonly expense?: { readonly id: string } | null;
  readonly contribution?: { readonly id: string } | null;
  readonly repayment?: { readonly id: string } | null;
}

/**
 * The legs of one write, read as one movement: how much and which way is the
 * domain's `movementSize`.
 */
export interface Movement<T extends JournalLeg> extends MovementSize {
  /** Stable across renders: the group, the source record, or the entry itself. */
  readonly key: string;
  /** Newest-first within the movement, in the order the journal returned them. */
  readonly entries: readonly T[];
}

/** What ties the legs of one write together. */
export function movementKey(leg: JournalLeg): string {
  const source =
    leg.groupId ??
    leg.revenue?.id ??
    leg.expense?.id ??
    leg.contribution?.id ??
    leg.repayment?.id ??
    leg.id;

  // A reversal carries its original's source links — and a transfer's group —
  // so the journal can still say what was cancelled. Keyed apart, or an entry
  // and its cancellation would add up to one movement of nothing.
  return leg.reversesId ? `reversal:${source}` : source;
}

export function groupMovements<T extends JournalLeg>(entries: readonly T[]): Movement<T>[] {
  const byKey = new Map<string, T[]>();
  const order: string[] = [];

  for (const entry of entries) {
    const key = movementKey(entry);
    const bucket = byKey.get(key);
    if (bucket) bucket.push(entry);
    else {
      byKey.set(key, [entry]);
      order.push(key);
    }
  }

  return order.map((key) => {
    const entries = byKey.get(key)!;
    return { key, entries, ...movementSize(entries.map((entry) => entry.amount)) };
  });
}

/**
 * The journal read the way a cash book is ruled: the date written once, the
 * day's rows under it, and on the rule the balance at the end of that day.
 *
 * The rows arrive newest first, so the first day is the one nearest the end
 * of the period and its balance is the period's closing balance — the figure
 * the statement above the journal already shows, handed in as `closing`. Each
 * earlier day's balance is the later day's less what the later day moved.
 * That holds because a day's rule depends only on the days above it, which the
 * page holds whole: a page cut inside a day by "load more" still rules that
 * day correctly, since what it moved is not yet needed.
 *
 * Nothing is stored and nothing is summed on the database's behalf: the
 * closing balance is the database's `SUM(amount)` and the rest is subtraction
 * over rows already on the page. The caller passes no `closing` when the page
 * is not anchored at the period's end — a search that keeps some rows back, a
 * page whose newest rows were left off — and no balance is drawn.
 */
export interface DayOfRows<T> {
  /** The day the rows were posted; stable, so it is the React key too. */
  readonly day: BusinessDay;
  /** Newest first, in the order the journal returned them. */
  readonly rows: readonly T[];
  /** The balance at the end of the day, when the list can vouch for it. */
  readonly balance: number | undefined;
}

export function groupByDay<T>(
  rows: readonly T[],
  dayOf: (row: T) => BusinessDay,
  running?: { readonly closing: number; readonly amountOf: (row: T) => number },
): DayOfRows<T>[] {
  const days: { day: BusinessDay; rows: T[] }[] = [];
  for (const row of rows) {
    const day = dayOf(row);
    const last = days.at(-1);
    if (last && last.day === day) last.rows.push(row);
    else days.push({ day, rows: [row] });
  }

  let balance = running?.closing;
  return days.map(({ day, rows }) => {
    const ruled = { day, rows, balance };
    if (balance !== undefined && running) {
      balance -= rows.reduce((total, row) => total + running.amountOf(row), 0);
    }
    return ruled;
  });
}

/** A record a journal line names, and the one it replaced when it is a correction. */
interface Source {
  readonly id: string;
  readonly correctsId?: string | null;
}

/** What a journal line says about where it came from. */
export interface SourceOfLine {
  readonly kind?: string;
  readonly groupId?: string | null;
  readonly revenue: Source | null;
  readonly expense: Source | null;
  readonly contribution: Source | null;
  readonly repayment: Source | null;
  readonly debt: Source | null;
  readonly sale: Source | null;
  readonly payout: Source | null;
  readonly cashCount?: Source | null;
}

/**
 * The record a line's own record corrects, when it is a correction: what
 * lets a journal row wear the same badge the lists do. Where the line is read
 * is `sourceHref` (`@/lib/routes`).
 */
export function sourceCorrectsId(line: SourceOfLine): string | null {
  const source =
    line.revenue ??
    line.expense ??
    line.contribution ??
    line.payout ??
    line.debt ??
    line.repayment ??
    line.sale ??
    line.cashCount ??
    null;
  return source?.correctsId ?? null;
}
