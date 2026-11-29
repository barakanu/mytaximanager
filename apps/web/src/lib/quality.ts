/**
 * Turning a figure into a claim about how worried to be.
 *
 * Kept out of the pages because a threshold decided inline is a threshold that
 * differs between two screens showing the same number, and because the reason
 * for each band is worth writing down once. The thresholds themselves are a
 * manager's to set (`FleetSettings`, Settings → Reminders and alerts): each
 * function is handed the settings the page read.
 */

import { type FleetSettings, returnDirection } from "@mtm/domain";

/** Where a report's figures turn from one colour to the next. */
type ReportThresholds = Pick<
  FleetSettings,
  | "targetMetRate"
  | "completenessGoodFrom"
  | "completenessFairFrom"
  | "completenessPoorFrom"
  | "paybackHorizonWeeks"
>;

/**
 * How worried to be about a figure — the one vocabulary a figure is drawn in.
 *
 * `Stat` and `Figure` take exactly this, so an answer from the functions below
 * goes straight into the prop. It was called `Tone` until `Badge` turned out
 * to export a different, five-value `Tone` of its own; a name that says what it
 * tones is cheaper than two imports a reader has to tell apart.
 */
export type FigureTone = "default" | "positive" | "warning" | "critical";

/**
 * What a badge may claim. Wider than `FigureTone`: a badge has `neutral` and
 * `info`, which are states rather than severities.
 *
 * Declared here, beside the functions that choose one, rather than in the
 * component that draws it: a helper in `lib` does not reach up into
 * `components` for a type.
 */
export type BadgeTone = "neutral" | "positive" | "warning" | "critical" | "info";

/**
 * How complete the record is, as a share of the operable days that carry an
 * entry.
 *
 * Anything short of every day is a caveat on every figure on the page, so a
 * complete record is the only state that reads as good. But a single missing
 * day out of three hundred and sixty is not an emergency, and painting it the
 * same red as a third of the quarter missing is how a warning stops being read
 * at all — which was the previous behaviour: any gap at all, however small, and
 * the tile turned red. Where each band starts is a setting: complete from
 * 100 %, plain from 95 %, worth a look from 80 % unless a manager says
 * otherwise.
 */
export function completenessTone(rate: number | null, thresholds: ReportThresholds): FigureTone {
  if (rate === null) return "default";
  if (rate >= thresholds.completenessGoodFrom) return "positive";
  if (rate >= thresholds.completenessFairFrom) return "default";
  if (rate >= thresholds.completenessPoorFrom) return "warning";
  return "critical";
}

/**
 * How a motorcycle's payback is going.
 *
 * Negative means it has cost more than it has brought in since it entered
 * service, which is the one state on that screen that asks for a decision.
 */
export function recoveryTone(rate: number | null): FigureTone {
  if (rate === null) return "default";
  if (rate < 0) return "critical";
  if (rate >= 100) return "positive";
  return "default";
}

/**
 * The capital's return as a figure's tone: green for a gain, red for a loss,
 * plain ink when even or unknown (`returnDirection` decides which).
 */
export function returnTone(gainRate: number | null): FigureTone {
  return RETURN_TONE[returnDirection(gainRate)];
}

const RETURN_TONE = {
  GAIN: "positive",
  LOSS: "critical",
  NONE: "default",
} as const satisfies Record<ReturnType<typeof returnDirection>, FigureTone>;

/**
 * Whether a motorcycle met its adjusted target: at or above the share of it
 * the settings call met (`targetMetRate`, 85 % unless a manager says
 * otherwise). A product choice, not a rule of the books: nothing is recorded
 * or refused by it, only coloured.
 *
 * A rate of `null` has not: no target was set for the period, so there is
 * nothing it can be said to have met. The performance screen paints both the
 * badge and the progress bar from this one answer — they used to compare the
 * threshold twice, in two spellings, a dozen lines apart.
 */
export function meetsTarget(rate: number | null, thresholds: ReportThresholds): boolean {
  return rate !== null && rate >= thresholds.targetMetRate;
}

/**
 * The same answer for a figure: green once the target is met, amber under it,
 * plain ink when there was no target to meet.
 *
 * The dashboard and the performance screen both draw the adjusted rate; asked
 * here once, the two cannot paint the same number in different colours.
 */
export function targetTone(rate: number | null, thresholds: ReportThresholds): FigureTone {
  if (rate === null) return "default";
  return meetsTarget(rate, thresholds) ? "positive" : "warning";
}

/**
 * Beyond this, a payback projection stops being information.
 *
 * The estimate divides what is left by the recent weekly pace. A machine that
 * has been in the garage all quarter has a pace near zero and a projection in
 * the hundreds of weeks — arithmetically correct, and read as a promise that it
 * will pay for itself in eleven years. Past this horizon the honest answer is
 * that the current pace does not pay it back.
 *
 * A product choice, like the rate that reads as a target met: how far out a
 * projection is still worth quoting is a judgement, not arithmetic, and a
 * manager's to set (`paybackHorizonWeeks`, three years unless they say
 * otherwise).
 */
export function isProjectionMeaningful(
  weeks: number | null,
  thresholds: ReportThresholds,
): weeks is number {
  return weeks !== null && weeks <= thresholds.paybackHorizonWeeks;
}
