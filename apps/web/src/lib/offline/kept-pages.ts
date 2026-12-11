/**
 * What the service worker keeps of this account's pages, told from the page.
 *
 * `public/sw.js` keeps the day's entry screen, and the recent days still waiting
 * for an entry, so they open with no network. The worker cannot see a session:
 * the page tells it what to keep, and when to forget.
 */

/**
 * The messages a page sends the worker, and the one it sends back.
 *
 * The worker is a plain script and cannot import this module, so it spells
 * them once more (`MESSAGES` in `public/sw.js`); `lib/service-worker.test.ts`
 * holds the two spellings to each other, and sends every message by these.
 */
export const WORKER_MESSAGES = {
  /** Forget every kept page. */
  forgetPages: "forget-pages",
  /** Keep these catch-up days' pages, and forget any other day's. */
  keepDays: "keep-days",
  /** Is the day's entry page kept? Asked on a `MessageChannel` port. */
  askKeptPages: "kept-pages?",
  /** The answer, on that port. */
  keptPages: "kept-pages",
} as const;

function tellWorker(message: { type: string; [key: string]: unknown }): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.ready
    .then((registration) => registration.active?.postMessage(message))
    .catch(() => undefined);
}

/**
 * Forgets every kept page. A copy of one person's day — their motorcycles,
 * their drivers — must not open for whoever holds the phone next.
 */
export function forgetKeptPages(): void {
  tellWorker({ type: WORKER_MESSAGES.forgetPages });
}

/**
 * Keeps the entry pages of these days, and forgets any other day's.
 *
 * Sent by the day's screen with the catch-up list it was rendered with, so a
 * missed day recorded from the yard does not open on the offline page — and a
 * day since caught up does not linger on the device.
 */
export function keepDayPages(days: readonly string[]): void {
  tellWorker({ type: WORKER_MESSAGES.keepDays, days: [...days] });
}
