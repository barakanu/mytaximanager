"use client";

import { useEffect } from "react";
import { wakeDelayMs } from "@mtm/domain/offline/backoff";

/**
 * Wakes the queue when the moment it is waiting for arrives.
 *
 * A backoff expiring and an undo window closing are the two things that make
 * the queue sendable again without the browser saying anything: no `online`
 * event, no visibility change, nothing to announce it. So whoever holds a
 * deadline sets a timer for it, a little past it — `wakeDelayMs` explains the
 * margin — and drains if the device is reachable by then. If it is not, the
 * usual triggers take over when it comes back.
 *
 * Both queues use this, which is why it is written here once: the sync badge
 * for the entries, and `QueueOwner` for the photographs on a device with no
 * badge on screen.
 */
export function useWakeWhenDue(
  nextAttemptAt: number | null,
  drain: () => void | Promise<void>,
): void {
  useEffect(() => {
    if (nextAttemptAt === null) return;
    const timer = setTimeout(() => {
      if (navigator.onLine) void drain();
    }, wakeDelayMs(nextAttemptAt));
    return () => clearTimeout(timer);
  }, [nextAttemptAt, drain]);
}
