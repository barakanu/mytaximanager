"use client";

import type { PendingPhoto } from "./queue-view";
import { useDeviceQueue } from "./use-device-queue";

/**
 * The photographs waiting on the device, without their bytes, for the screens
 * that show them beside the record they document — read from the one live
 * query every queue screen shares (`queue-view.ts`).
 */
export function usePendingPhotos(): readonly PendingPhoto[] {
  return useDeviceQueue().photos;
}
