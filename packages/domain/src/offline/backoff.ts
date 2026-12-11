/**
 * Offline flush backoff.
 *
 * A sick server must not be hammered on every `online` / visibility event.
 * Attempts accumulate on 5xx; the next drain waits accordingly. Money stays in
 * the queue — only the retry cadence slows down.
 */

/** Delay before the next flush attempt, keyed by how many 5xx the batch has seen. */
const BACKOFF_MS = [0, 2_000, 8_000, 30_000, 120_000] as const;

export function flushDelayMs(attempts: number): number {
  if (attempts <= 0) return 0;
  const index = Math.min(attempts, BACKOFF_MS.length - 1);
  return BACKOFF_MS[index]!;
}

/**
 * How long past a window to wake: enough that `isFlushDeferred` reads false.
 *
 * A timer that fires exactly on the boundary finds the item deferred still, by
 * a millisecond of clock skew or a rounded-down timer, sends nothing, and
 * leaves the queue waiting for the next `online` or visibility event — which,
 * on a phone in a pocket, may not come for hours.
 */
const SETTLE_MARGIN_MS = 50;

/** When to wake for an item due at `nextAttemptAt`, counted from now. */
export function wakeDelayMs(nextAttemptAt: number, now = Date.now()): number {
  return Math.max(0, nextAttemptAt - now) + SETTLE_MARGIN_MS;
}

/**
 * True while the entry can still be taken back.
 *
 * Apart from the backoff, because the two are not alike: a backoff is the
 * device's own caution and a manager may override it, an undo window is a
 * promise made to him and nothing sends the entry before it closes.
 */
export function isHeldForUndo(item: { holdUntil?: number | undefined }, now = Date.now()): boolean {
  return item.holdUntil !== undefined && item.holdUntil > now;
}

/** True when this mutation is still inside its backoff window, or still held for an undo. */
export function isFlushDeferred(
  item: { nextRetryAt?: number | undefined; holdUntil?: number | undefined },
  now = Date.now(),
): boolean {
  const waitUntil = earliestAttemptAt(item);
  return waitUntil !== null && waitUntil > now;
}

/** The first moment the item may be sent, or `null` when nothing holds it back. */
export function earliestAttemptAt(item: {
  nextRetryAt?: number | undefined;
  holdUntil?: number | undefined;
}): number | null {
  const moments = [item.nextRetryAt, item.holdUntil].filter(
    (value): value is number => typeof value === "number",
  );
  return moments.length === 0 ? null : Math.max(...moments);
}

/**
 * The first moment among `moments` that is still ahead, or `null` when none is.
 *
 * What the queue wakes for after a drain, and what the badge counts down to:
 * the first item that may go again. A moment already past is not a reason to
 * wait — the item is sendable now, and the drain that left it has already
 * decided about it.
 */
export function nextAttemptAmong(
  moments: Iterable<number | null | undefined>,
  now = Date.now(),
): number | null {
  let next: number | null = null;
  for (const moment of moments) {
    if (typeof moment !== "number" || moment <= now) continue;
    if (next === null || moment < next) next = moment;
  }
  return next;
}

/**
 * Which of two wake-up moments to keep: the sooner, unless the one held is
 * already past.
 *
 * Every report of a backoff says when its item may go; whoever holds the one
 * timer that wakes the queue keeps the earliest still ahead. A moment already
 * past has done its waking (or was missed while the tab slept), so a new one
 * replaces it even when later.
 */
export function soonerWake(current: number | null, wakeAt: number, now = Date.now()): number {
  return current === null || current <= now || wakeAt < current ? wakeAt : current;
}
