"use client";

import { useSyncExternalStore } from "react";
import {
  type DeviceQueue,
  NO_DEVICE_QUEUE,
  readDeviceQueue,
  subscribeToDeviceQueue,
} from "./queue-view";

/** What the device holds, read live; nothing on the server, where there is no device. */
export function useDeviceQueue(): DeviceQueue {
  return useSyncExternalStore(subscribeToDeviceQueue, readDeviceQueue, () => NO_DEVICE_QUEUE);
}
