"use client";

import { useEffect } from "react";
import { type DrainRequest, onDrainRequested } from "@mtm/domain/offline/drain-request";

/**
 * Runs `drain` at every moment the queue may have become sendable: the page
 * mounting with a network, the network coming back, the tab coming back into
 * view, and a control elsewhere on the page asking (`requestDrain`).
 *
 * The browser's `online` event is not always fired after a sleep or a network
 * handover, so the tab becoming visible again is a trigger too. A control
 * asks rather than drains on its own, so the one loop that shows the queue's
 * state hears what landed.
 *
 * One drain loop per tab mounts this: the sync badge for a manager, the silent
 * `QueueOwner` for everyone else. The account the drain works for is named
 * before this runs (`QueueOwner`, in a layout effect).
 */
export function useDrainTriggers(
  drain: (request?: DrainRequest) => void | Promise<void>,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const run = (request?: DrainRequest) => void drain(request);
    const onOnline = () => run();
    const onVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) run();
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const stopListening = onDrainRequested(run);
    if (navigator.onLine) run();

    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      stopListening();
    };
  }, [drain, enabled]);
}
