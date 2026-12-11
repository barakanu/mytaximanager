/** How much of a note a list row shows for it. */
const LOG_ENTRY_TITLE_LENGTH = 80;

/**
 * The line a list shows for a note: its first line, cut to `length`.
 *
 * A note is a paragraph or three; a row has one line. The first line is what
 * the writer led with, and an ellipsis says there is more without pretending
 * to summarise it. Whitespace inside the line is collapsed, so a note typed
 * with two spaces after a full stop does not look different from its
 * neighbours.
 */
export function logEntryTitle(text: string, length = LOG_ENTRY_TITLE_LENGTH): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  if (firstLine.length <= length) return firstLine;
  // Cut on a word where one falls in the last quarter, so a row never ends
  // mid-syllable when it can help it.
  const cut = firstLine.slice(0, length);
  const lastSpace = cut.lastIndexOf(" ");
  const kept = lastSpace >= Math.floor(length * 0.75) ? cut.slice(0, lastSpace) : cut;
  return `${kept.trimEnd()}…`;
}
