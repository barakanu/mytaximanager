/**
 * What a burst of credential checks answered, counted by answer.
 *
 * A check answers `{ ok: true }` or a refusal with its key; a write that asked
 * for the password throws the refusal instead. Both land here as the sentence
 * the person would read, so a burst can be judged by how many were verified
 * and how many turned away before the hash was touched.
 */
type Answer = { readonly ok: true } | { readonly ok: false; readonly messageKey: string };

export function tally(
  outcomes: readonly (Answer | PromiseSettledResult<unknown>)[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const outcome of outcomes) {
    const key = keyOf(outcome);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function keyOf(outcome: Answer | PromiseSettledResult<unknown>): string {
  if ("status" in outcome) {
    return outcome.status === "fulfilled"
      ? "ok"
      : ((outcome.reason as { messageKey?: string }).messageKey ?? "other");
  }
  return outcome.ok ? "ok" : outcome.messageKey;
}
