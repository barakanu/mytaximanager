"use client";

import { useMemo } from "react";
import type { BusinessDay } from "@mtm/domain";
import { useDeviceQueue } from "@/lib/offline/use-device-queue";
import { type QueuedEntries, queuedEntriesOf } from "./queued-entries";

/**
 * This day's queued takings for this account, read live from the device's one
 * query (`queuedEntriesOf` says what is kept of it). Nothing on the server,
 * where there is no device.
 */
export function useQueuedEntries(day: BusinessDay, ownerId: string): QueuedEntries {
  const device = useDeviceQueue();
  return useMemo(() => queuedEntriesOf(device, day, ownerId), [device, day, ownerId]);
}
