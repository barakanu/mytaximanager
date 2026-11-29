/**
 * Asking whoever owns the drain to run it now.
 *
 * One drain loop per tab shows the queue's state and reads the server again
 * once something has landed: the sync badge for a manager (`useSync`), the
 * silent `QueueOwner` for everyone else. A control elsewhere on the page — a
 * "retry" on a refused row under a list, a "send now" — must not start a drain
 * of its own: the page would not hear that the entry left the device, and the
 * list it sits under would go on reading "not recorded" until a reload. So it
 * asks, and the one drain loop answers.
 */

export interface DrainRequest {
  /** Send what is inside its backoff window too; never what is still held for an undo. */
  readonly force?: boolean;
}

const listeners = new Set<(request: DrainRequest) => void>();

export function onDrainRequested(listener: (request: DrainRequest) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function requestDrain(request: DrainRequest = {}): void {
  for (const listener of listeners) listener(request);
}
