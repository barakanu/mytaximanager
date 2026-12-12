/**
 * Ask the browser to keep the on-device queue through storage pressure.
 *
 * IndexedDB survives a crash and a flat battery; it does not survive eviction
 * when the origin is treated as best-effort storage (common on iOS Safari when
 * the site is not installed). `navigator.storage.persist()` is the one request
 * the platform offers. A refusal is not an error — the queue still works — but
 * the sync panel must be able to say so when entries are waiting.
 *
 * Asked once per page lifetime, the first time a signed-in layout names a
 * queue owner. Feature detection and a try/catch keep old browsers quiet.
 */

export type StorageDurability = "unknown" | "persistent" | "best-effort" | "unsupported";

let state: StorageDurability = "unknown";
let asked = false;
const listeners = new Set<() => void>();

function publish(next: StorageDurability): void {
  if (state === next) return;
  state = next;
  for (const listener of listeners) listener();
}

/** What the last ask answered, or `unknown` before any ask. */
export function storageDurability(): StorageDurability {
  return state;
}

/** Hears a durability answer. Returns the way to stop listening. */
export function onStorageDurabilityChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Ask once. Safe to call again: a second call returns the same answer without
 * hitting the browser API.
 */
export async function ensurePersistentStorage(
  storage: Pick<StorageManager, "persist" | "persisted"> | null | undefined = typeof navigator ===
  "undefined"
    ? undefined
    : navigator.storage,
): Promise<StorageDurability> {
  if (asked) return state;
  asked = true;

  if (!storage || typeof storage.persist !== "function") {
    publish("unsupported");
    return state;
  }

  try {
    if (typeof storage.persisted === "function" && (await storage.persisted())) {
      publish("persistent");
      return state;
    }
    const granted = await storage.persist();
    publish(granted ? "persistent" : "best-effort");
  } catch {
    // Private mode, a denied permission prompt, a broken polyfill: treat as
    // best-effort so the panel can warn when something is waiting.
    publish("best-effort");
  }
  return state;
}

/** Clears the once-per-page latch so a test can ask again. */
export function resetStorageDurabilityForTests(): void {
  state = "unknown";
  asked = false;
}
