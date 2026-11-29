import type { IconName } from "@/components/ui/icon";
import type { BadgeTone } from "@/lib/quality";

/**
 * What a tone looks like, once for every component that draws one.
 *
 * A notice, a folded alert, a toast and a badge each carried their own table
 * from tone to classes, and a fifth component would have carried a fifth. The
 * soft surface and the ink on it are one pair per tone — the pairs
 * `lib/theme-contrast.test.ts` holds — so they are written here and nowhere
 * else.
 */

/** A tone that makes a claim, as opposed to `neutral`, which makes none. */
export type ClaimTone = Exclude<BadgeTone, "neutral">;

/** The soft surface a tone is drawn on, and the ink that reads on it. */
export const SOFT_SURFACE: Readonly<Record<BadgeTone, string>> = {
  neutral: "bg-fill text-ink-muted",
  positive: "bg-positive-soft text-positive",
  warning: "bg-warning-soft text-warning",
  critical: "bg-critical-soft text-critical",
  // Information is not a state: the neutral wash, so the accent stays the
  // primary action's alone.
  info: "bg-fill text-ink",
};

/** The tone alone, for a glyph on a solid surface (a toast): the words keep the text's ink. */
export const TONE_INK: Readonly<Record<ClaimTone, string>> = {
  positive: "text-positive",
  warning: "text-warning",
  critical: "text-critical",
  info: "text-ink-muted",
};

/**
 * The glyph beside a claim, so the claim survives being read in the sun, or
 * by someone who does not tell red from green: a check for good news, an
 * "i" for information, the alert for anything that asks for attention.
 */
export function toneIcon(tone: ClaimTone): IconName {
  if (tone === "positive") return "check";
  if (tone === "info") return "info";
  return "alert";
}
