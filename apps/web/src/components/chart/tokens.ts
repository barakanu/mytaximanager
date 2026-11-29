/**
 * Chart colours.
 *
 * Three slots, re-checked against both of this application's chart surfaces
 * (`--color-surface-1` and `--color-surface-2`, in the light and the dark
 * palette): every slot clears 3:1 on each, and the three are told apart by
 * hue and by lightness both, for a reader who does not separate red from
 * green. Adding a fourth slot would require re-running that check, not
 * picking a hue that looks about right.
 *
 * The money collected is drawn in a neutral grey: the bar is what the chart
 * is about, and it needs no colour to be read. The accent is the primary
 * action's, and a cab-yellow bar beside a cab-yellow button was two things
 * asking to be pressed. Only what carries a verdict — a shortfall, a recovery
 * — is coloured, in tones held back like the status tones.
 *
 * Status colours are deliberately absent: they mean a state, and reusing one as
 * "the next series" would make a chart say something it does not mean.
 */
export const SERIES = {
  /** Money actually collected — warm charcoal grey, of the same hue as the page. */
  actual: "#888274",
  /** What was not collected, and why — terracotta, held back like the critical tone. */
  shortfall: "#c46b36",
  /** Investment already earned back — green, held back like the positive tone. */
  recovered: "#309564",
} as const;

/**
 * Recessive furniture: the track a bar sits in, the grid, the target rule.
 *
 * Written as `var()` rather than hex so the chart furniture follows the
 * surfaces if they ever move; the series above cannot, because their values are
 * what the palette check was run against.
 */
export const CHART_INK = {
  grid: "var(--color-line)",
  // The target is a mark, not furniture: it has to stay legible where it
  // crosses a bar as well as where it sits above one.
  reference: "var(--color-ink)",
  track: "var(--color-surface-2)",
  /**
   * A magnitude with no verdict in it: a day stood down on purpose, an advance
   * a driver is paying back. Ink rather than a fourth hue, because it is not a
   * series to tell apart from the three above — drawn in the shortfall's orange
   * a decision read as a loss, and in the recovery's green a debt read as good
   * news.
   */
  neutral: "var(--color-ink-faint)",
} as const;
