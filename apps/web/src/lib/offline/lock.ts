/**
 * Runs `task` with one of the device's queues to itself.
 *
 * `online`, `visibilitychange` and a page mounting can all start a drain at the
 * same moment, and two tabs can each start one. The server makes a replayed
 * entry harmless, but a photograph uploaded twice is megabytes paid for twice on
 * the connection least able to afford it. The Web Locks API serialises drains
 * across every tab; where it is missing, one drain at a time per tab is the
 * fallback.
 *
 * One lock per queue, not one for both. A photograph can take minutes to go up
 * on a weak connection, and the day's takings must not wait behind it — in this
 * tab or any other.
 *
 * A drain that queues behind another reads the queue afresh, so it sends only
 * what the first one left. Every request made under a lock carries a timeout: a
 * connection that accepts a request and never answers must not hold a queue for
 * good.
 */

export type QueueName = "entries" | "photos";

const LOCK_NAMES: Record<QueueName, string> = {
  entries: "mtm-offline-entries",
  photos: "mtm-offline-photos",
};

const localTails: Record<QueueName, Promise<unknown>> = {
  entries: Promise.resolve(),
  photos: Promise.resolve(),
};

export function withQueueLock<T>(queue: QueueName, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  // The lock is held until the promise the callback returns settles, and
  // `request` resolves with that promise's value, not the promise itself.
  if (locks) return locks.request(LOCK_NAMES[queue], task) as unknown as Promise<T>;

  const run = localTails[queue].then(task, task);
  localTails[queue] = run.catch(() => undefined);
  return run;
}
