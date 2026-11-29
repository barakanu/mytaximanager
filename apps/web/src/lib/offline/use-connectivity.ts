"use client";

import { useSyncExternalStore } from "react";
import {
  ASSUMED_CONNECTIVITY,
  type Connectivity,
  readConnectivity,
  subscribeToConnectivity,
} from "./connectivity";

/** Whether this device can reach the application, re-rendered when that changes. */
export function useConnectivity(): Connectivity {
  return useSyncExternalStore(
    subscribeToConnectivity,
    readConnectivity,
    () => ASSUMED_CONNECTIVITY,
  );
}
