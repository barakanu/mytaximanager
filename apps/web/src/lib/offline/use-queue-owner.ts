"use client";

import { useSyncExternalStore } from "react";
import { onQueueOwnerChange, queueOwner } from "@mtm/domain/offline/owner";

/**
 * The account this tab's queue works for, as a component needs it: read again
 * when the signed-in layout names it, which may be after the component first
 * rendered. `null` on the server, where there is no queue.
 */
export function useQueueOwner(): string | null {
  return useSyncExternalStore(onQueueOwnerChange, queueOwner, () => null);
}
