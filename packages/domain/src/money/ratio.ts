/** Figures held against each other: a share of a whole, a change on a period. */

/**
 * `part` as a percentage of `whole`, unrounded. `null` when the base is zero.
 *
 * Rounding is the formatter's, once, at the precision its reader needs: a rate
 * rounded here was rounded again on screen, and every rule that compared one
 * (a target met, a gain or a loss) decided on a figure nobody computed.
 */
export function percentageOf(part: number, whole: number): number | null {
  if (whole === 0) return null;
  return (part * 100) / whole;
}

/** How a figure reads beside the same figure a period earlier. */
type PeriodChange =
  | { readonly as: "difference"; readonly minorUnits: number }
  | { readonly as: "percent"; readonly percent: number };

/**
 * A figure held against the same figure a period earlier.
 *
 * A percentage where there was something to divide by, the difference in money
 * otherwise. "Something" is at least a tenth of the current figure: against a
 * smaller base a percentage is a large number about a small week — a fleet that
 * collected 500 the week it started and 10 000 the week after did not do
 * "+1 900 %", it did 9 500 more — and the difference in money says it plainly.
 * `crossesZero` is for a figure that can go from profit to loss, where a
 * percentage says nothing whatever the base: a result that went from -1000 to
 * 1000 did not improve by minus two hundred per cent.
 *
 * The Monday digest and the dashboard show the same comparison of the same
 * figures, so which of the two forms it takes is decided here rather than once
 * in each. How the answer is then worded stays each screen's own business.
 */
export function changeAgainst(
  current: number,
  before: number,
  options: { readonly crossesZero?: boolean } = {},
): PeriodChange {
  // Integers compared as integers: `before < current / 10` would put a
  // floating-point quotient next to a whole number of minor units.
  const baseTooSmall = before <= 0 || before * 10 < current;
  return options.crossesZero || baseTooSmall
    ? { as: "difference", minorUnits: current - before }
    : { as: "percent", percent: ((current - before) / before) * 100 };
}
