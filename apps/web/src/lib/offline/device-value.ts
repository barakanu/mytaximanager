/**
 * One small value kept in the browser's `localStorage`, beside the queue.
 *
 * For a fact that is one word or one number, that every tab of the origin must
 * see change (the `storage` event), and that is read without waiting — the
 * moment an entry last left the device, the screen that is home for whoever
 * last signed in. Not for anything that must survive: a browser that refuses
 * storage — private mode, a full disk — loses the value, and every read and
 * write here swallows the refusal so that it loses nothing else.
 */

export type DeviceStore = Pick<Storage, "getItem" | "setItem">;

/** The browser's storage, or nothing where there is none or it may not be touched. */
function deviceStore(): DeviceStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readDeviceValue(key: string, store = deviceStore()): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeDeviceValue(key: string, value: string, store = deviceStore()): void {
  try {
    store?.setItem(key, value);
  } catch {
    // Refused by the browser: see the header.
  }
}

/**
 * Hears another tab write `key`, with the value it wrote (`null` when it was
 * removed). Returns the way to stop listening; nothing is heard where there is
 * no window, as in the server render.
 */
export function onDeviceValueChange(
  key: string,
  listener: (value: string | null) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const heard = (event: StorageEvent) => {
    if (event.key === key) listener(event.newValue);
  };
  window.addEventListener("storage", heard);
  return () => window.removeEventListener("storage", heard);
}
