/**
 * A movement: one thing that happened to the money, read back from the ledger
 * lines it posted.
 *
 * One write often posts more than one line: a full day's takings splits
 * between the cash box and the maintenance fund, a transfer takes money out of
 * one account and puts it into the other, and a void adds the opposite of
 * every line it cancels. A reader asks what moved — how much, which way, and
 * whether it still stands — not what each leg says; these rules answer that
 * once, for the journal's list and for a movement's own page.
 */

/** How much a set of legs moved, and whether it moved sideways. */
export interface MovementSize {
  /**
   * The signed total when every leg pulls the same way — takings that landed
   * in two accounts are one sum of money — and the size of the move when they
   * do not, which is the case for a transfer between the two accounts.
   */
  readonly amount: number;
  /**
   * True when the legs pull both ways: money that changed account without
   * entering or leaving the operation. Its net (zero) would say nothing
   * happened.
   */
  readonly internal: boolean;
}

export function movementSize(amounts: readonly number[]): MovementSize {
  let net = 0;
  let positive = 0;
  let negative = 0;
  for (const amount of amounts) {
    net += amount;
    if (amount > 0) positive += amount;
    else negative += amount;
  }
  const internal = positive > 0 && negative < 0;
  return { amount: internal ? positive : net, internal };
}

/** A posted line, as far as reading its movement needs. */
interface PostedLine {
  readonly amount: number;
  /** The line this one cancels, when it belongs to a void. */
  readonly reversesId: string | null;
}

export interface MovementOfLines<T extends PostedLine> extends MovementSize {
  /** The lines that moved the money, without the ones that cancel them. */
  readonly legs: readonly T[];
  /** The first line of the void, when the movement was cancelled; null while it stands. */
  readonly reversal: T | null;
}

/**
 * One ledger group's lines read as the movement they are.
 *
 * A void's reversing lines keep the group's id: listed with the legs they
 * cancel, a voided transfer reads +X −X −X +X and says nothing. The legs are
 * the movement; the reversal is its correction — when, by whom and why.
 */
export function movementOf<T extends PostedLine>(lines: readonly T[]): MovementOfLines<T> {
  const standing = lines.filter((line) => line.reversesId === null);
  const legs = standing.length > 0 ? standing : lines;
  return {
    ...movementSize(legs.map((leg) => leg.amount)),
    legs,
    reversal: lines.find((line) => line.reversesId !== null) ?? null,
  };
}
