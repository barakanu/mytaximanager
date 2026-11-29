/**
 * Marks shared by the navigation bar and its sheet. A leaf module: the bar
 * renders the sheet and the sheet wears the bar's marks, so neither may
 * import the other.
 */

/**
 * The bar's tabs: the current one's words in the text's own ink at a control's
 * weight, the others in the quiet ink. The open place's icon wears that
 * place's hue (`place-tone.ts`); the words do not, and the accent stays the
 * primary action's.
 */
export const CURRENT_TAB = "text-ink font-medium";
export const OTHER_TAB = "text-ink-faint";

/** Two letters for the avatar: the first of the first two words, or of the one. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
}
