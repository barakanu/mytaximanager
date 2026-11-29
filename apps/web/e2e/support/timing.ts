/**
 * How long the suite waits for what the on-device queue takes its time over.
 *
 * Everything else is waited for with Playwright's own five seconds: a page, a
 * form's answer. These are the two waits the application makes on purpose.
 */

/**
 * How long a one-tap entry may take to reach the server: it stays on the
 * device for its undo window first, then the margin a drain elsewhere
 * respects, then a round trip.
 */
export const HELD_ENTRY_TIMEOUT = 20_000;

/**
 * How long an entry a form handed to the queue may take to leave the device.
 *
 * A queued form says the entry was kept both when the server took it and when
 * it is still on the device — its first send failed and it waits out a
 * backoff, or the server's answer came after the form's foreground wait. A
 * spec that reads the entry back, or closes the browser holding it, waits for
 * the queue to empty first.
 */
export const DEVICE_QUEUE_TIMEOUT = 30_000;

/**
 * How long a spec's `beforeAll` may take to empty the books and record what
 * its tests read: the reset alone is a quarter of a minute on a loaded
 * machine, and each entry after it goes through the application's forms.
 */
export const SETUP_TIMEOUT = 180_000;
