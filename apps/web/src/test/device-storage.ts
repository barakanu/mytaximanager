import { vi } from "vitest";
import type { DeviceStore } from "@/lib/offline/device-value";

/** A `localStorage` that keeps what it is given, for one test. */
export function memoryStore(): DeviceStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

/** A `localStorage` the browser will not let anyone touch: private mode, a full disk. */
export const refusingStore: DeviceStore = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

/**
 * A window that only keeps `storage` listeners, so a test can play another
 * tab writing a value. Returns the way to fire the event.
 */
export function stubStorageEvents(): (event: Pick<StorageEvent, "key" | "newValue">) => void {
  const listeners = new Set<(event: StorageEvent) => void>();
  vi.stubGlobal("window", {
    addEventListener: (_: string, listener: (event: StorageEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: (event: StorageEvent) => void) =>
      listeners.delete(listener),
  });
  return (event) => {
    for (const listener of listeners) listener(event as StorageEvent);
  };
}
