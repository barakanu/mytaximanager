import type { DeviceDatabase } from "./db";

/**
 * The device's database, loaded with Dexie the first time something needs it.
 *
 * Every signed-in page carries the sync badge and the queue's owner, and
 * neither needs the database to render — only to drain, a moment after. Read
 * through here rather than imported, the queue keeps Dexie out of the shell
 * every page loads (about 30 KB compressed) and fetches it just after
 * hydration, when the first drain asks. The service worker keeps that chunk
 * like any other, so a page opened later with no network still has it.
 */
export async function openDatabase(): Promise<DeviceDatabase> {
  return (await import("./db")).database;
}
