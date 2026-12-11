import { expect, vi } from "vitest";

/**
 * The clock the queue suites run on.
 *
 * `setTimeout` and `clearTimeout` are the test's, so a form's wait or an undo
 * window ends when the test moves the clock — never because the machine running
 * the suite was slow, and never before the answer the test is about. The rest
 * stays real: `setImmediate`, on which the IndexedDB stand-in schedules its
 * work, and `Date`, which a test fakes itself when a moment matters.
 */
export function useQueueClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

/**
 * Ends a wait the device has started, however long it is: waits for its timer
 * to be set — the item is written to the device first, then the wait begins —
 * then moves the clock past it.
 */
export async function outlast(ms: number): Promise<void> {
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(ms);
}
