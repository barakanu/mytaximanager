"use client";

import { useSyncExternalStore } from "react";
import {
  onStorageDurabilityChange,
  storageDurability,
  type StorageDurability,
} from "./storage-persistence";

/**
 * Whether this origin's storage is persistent, as the last ask answered.
 * `unknown` on the server and before the first ask.
 */
export function useStorageDurability(): StorageDurability {
  return useSyncExternalStore(onStorageDurabilityChange, storageDurability, () => "unknown");
}
