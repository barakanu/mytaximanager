import { type Page, expect } from "@playwright/test";
import { DEVICE_QUEUE_TIMEOUT } from "./timing";

/**
 * What the browser keeps on the device: the queue a form hands an entry to.
 *
 * Read from the device's own database, not from the sync badge: the badge is
 * drawn from a live query a moment behind the write, so "no badge" right after
 * a save can mean "not drawn yet" as well as "nothing waiting".
 */

/** Entries and photographs still in the device's queue, refused ones included. */
function countQueued(page: Page): Promise<number> {
  return page.evaluate(async () => {
    // Opening a database that is not there would create it, empty, under the
    // application's feet: it is only read once the application has made it.
    if (!(await indexedDB.databases()).some((db) => db.name === "mytaximanager")) return 0;
    return new Promise<number>((resolve, reject) => {
      const opening = indexedDB.open("mytaximanager");
      opening.onerror = () => reject(opening.error ?? new Error("indexedDB open failed"));
      opening.onsuccess = () => {
        const database = opening.result;
        const stores = ["pending", "pendingAttachments"].filter((name) =>
          database.objectStoreNames.contains(name),
        );
        if (stores.length === 0) {
          database.close();
          resolve(0);
          return;
        }
        const transaction = database.transaction(stores, "readonly");
        const counts = stores.map((name) => transaction.objectStore(name).count());
        transaction.oncomplete = () => {
          database.close();
          resolve(counts.reduce((total, request) => total + request.result, 0));
        };
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("indexedDB transaction failed"));
      };
    });
  });
}

/**
 * Waits until everything this browser queued has left the device — taken by
 * the server, since a refused entry stays until someone lets it go.
 */
export async function expectDeviceQueueEmpty(page: Page): Promise<void> {
  await expect
    .poll(() => countQueued(page), { timeout: DEVICE_QUEUE_TIMEOUT, intervals: [250, 500, 1_000] })
    .toBe(0);
}
