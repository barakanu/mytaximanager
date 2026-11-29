/**
 * Free text a browser or a lookup hands the identity services, as it is
 * stored: trimmed, bounded, and `null` rather than empty.
 *
 * A User-Agent is written by the client and can be any length; a place name
 * comes from a file nobody here wrote. Before, each was cut in its own place
 * with its own rule, and the same User-Agent was cut twice on its way to two
 * tables.
 */

/** How much of a User-Agent is kept, wherever one is stored. */
export const USER_AGENT_MAX = 120;

/** Long enough for any address, v6 included, wherever one is stored. */
export const ADDRESS_MAX = 64;

/**
 * Trimmed, cut to `max`, and trimmed again where the cut fell on a space, so
 * bounding a value twice gives what bounding it once did.
 */
export function bounded(value: string | null | undefined, max: number): string | null {
  const kept = value?.trim().slice(0, max).trimEnd();
  return kept ? kept : null;
}
