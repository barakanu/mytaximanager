/**
 * Which server errors are worth reporting.
 *
 * Next hands `onRequestError` everything its server caught, including the
 * streams React abandons because the reader left: a prefetch the router
 * cancelled on navigation, a tab closed mid-render. Nothing broke, and the end
 * to end suite alone produces a dozen of them — reported, they would bury the
 * one error that matters. The message is compared here, in the process, and
 * never leaves it.
 */

const READER_LEFT = new Set([
  // React Flight, when the response stream is closed before it is complete.
  "The destination stream closed early.",
]);

export function isReaderDisconnect(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError") return true;
  return READER_LEFT.has(error.message);
}

/**
 * Keeps those same errors out of the process's own log.
 *
 * The production server prints every error it hands `onRequestError` before
 * the hook is asked (`instrumentationOnRequestError` in next-server), and the
 * hook cannot answer "not this one": an abandoned stream is three lines of
 * `⨯ Error: The destination stream closed early.` on stderr, 117 times in one
 * run of the end to end suite, and as often as a phone loses its network in
 * the field. The framework offers no setting for it, so the one channel it
 * writes errors to is narrowed instead: a call that carries a reader's
 * disconnect is dropped, and every other call goes through untouched.
 */
export function quietReaderDisconnects(target: Pick<Console, "error"> = console): void {
  const write = target.error;
  target.error = (...parts: unknown[]) => {
    if (parts.some(isReaderDisconnect)) return;
    write.apply(target, parts);
  };
}
