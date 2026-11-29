import {
  type DeviceStore,
  onDeviceValueChange,
  readDeviceValue,
  writeDeviceValue,
} from "./device-value";

/**
 * The last moment an entry left this device for the books.
 *
 * A page shows what the server held when the page was asked for. An entry that
 * lands just after — sent by the page being left, or by another tab — is in the
 * books and no longer on the device, and a page rendered a moment too early
 * shows it in neither place: not in the list, not under "on this device". A
 * manager who sees that types it again, and the books hold it twice.
 *
 * The queue cannot tell that page: it did not exist yet, or lives in another
 * tab. So the queue writes the moment down, and a page that was asked for
 * before it reads the server once more (`use-sync.ts`). A device value
 * (`device-value.ts`), not the queue's database: every tab sees it change, and
 * reading it does not wait. A browser that refuses it loses only this second
 * look, never an entry.
 */

const KEY = "mtm.offline.settledAt";

/**
 * Called by the queue when the server has taken an entry, just before the
 * entry is removed from the device — so that no moment exists at which it is
 * off the device with nothing said.
 */
export function markSettled(now: number = Date.now(), store?: DeviceStore | null): void {
  writeDeviceValue(KEY, String(now), store);
}

/**
 * True when an entry left the device at or after `moment`.
 *
 * Asked with the moment the page was requested (`performance.timeOrigin`): both
 * are this device's clock, and a page requested after the entry landed was
 * rendered with it.
 */
export function settledSince(moment: number, store?: DeviceStore | null): boolean {
  const settledAt = Number(readDeviceValue(KEY, store));
  return Number.isFinite(settledAt) && settledAt > 0 && settledAt >= moment;
}

/** Hears another tab's queue settle an entry. Returns the way to stop listening. */
export function onSettledElsewhere(listener: () => void): () => void {
  return onDeviceValueChange(KEY, (value) => {
    if (value !== null) listener();
  });
}
