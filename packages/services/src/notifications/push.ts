import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";
import { prisma } from "@mtm/database";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";

/**
 * Web push.
 *
 * Chosen over any messaging provider because it costs nothing, adds no third
 * party to the critical path, and the manager already has the application
 * installed on his phone — the subscription rides along with it.
 *
 * A push is a nudge, never a record: everything it announces is also visible in
 * the application, so a lost notification loses nothing.
 */

/** Bound how long a single endpoint may stall the reminder job. */
const PUSH_TIMEOUT_MS = 8_000;

let configured: boolean | null = null;
// Hoisted function; replaced only by `usePushSenderForTests`.
let sender: PushSender = sendWithTimeout;

/**
 * A VAPID variable as the deployment set it, or `null`: set to nothing — as
 * `.env.example` ships them — reads as unset.
 */
function vapid(name: "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT"): string | null {
  return process.env[name]?.trim() || null;
}

/** Push is optional: without keys the application runs, simply without nudges. */
function ensureConfigured(): boolean {
  if (configured !== null) return configured;

  const publicKey = vapid("VAPID_PUBLIC_KEY");
  const privateKey = vapid("VAPID_PRIVATE_KEY");
  const subject = vapid("VAPID_SUBJECT");

  if (!publicKey || !privateKey || !subject) {
    configured = false;
    return false;
  }

  setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

/** Clears the VAPID cache so tests can change keys mid-suite. */
export function resetPushConfigForTests(): void {
  configured = null;
  sender = sendWithTimeout;
}

type PushSender = (subscription: PushSubscription, payload: string) => Promise<void>;

/**
 * Delivers through the given function instead of the push services until
 * `resetPushConfigForTests`. Also counts push as configured, since a suite
 * that replaces the sender is not testing the VAPID check.
 */
export function usePushSenderForTests(next: PushSender): void {
  sender = next;
  configured = true;
}

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  readonly url?: string;
}

export interface PushOutcome {
  readonly sent: number;
  readonly removed: number;
  /** Devices that did not take the message for a reason that may pass. */
  readonly failed: number;
  readonly skipped: boolean;
}

async function sendWithTimeout(subscription: PushSubscription, payload: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      sendNotification(subscription, payload),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("push_timeout")), PUSH_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Sends to every device a user has registered.
 *
 * A subscription refused with 404 or 410 belongs to a browser that has dropped
 * it — an uninstall, cleared data, a new phone. Those are deleted rather than
 * retried forever; anything else is left alone, since it may be transient.
 */
export async function pushToUser(userId: string, message: PushMessage): Promise<PushOutcome> {
  if (!ensureConfigured()) return { sent: 0, removed: 0, failed: 0, skipped: true };

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });

  const payload = JSON.stringify(message);
  const stale: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await sender(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          payload,
        );
        sent += 1;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          stale.push(subscription.id);
          return;
        }
        // Transient (timeout, 5xx): leave the row; the next attempt can try.
        failed += 1;
        log("error", "push.send.failed", { error: errorName(error) });
      }
    }),
  );

  if (stale.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: stale } } });
  }

  return { sent, removed: stale.length, failed, skipped: false };
}

/**
 * The public key the browser needs to subscribe, or `null` when push is off —
 * an empty variable included, or the browser is handed a key that cannot
 * subscribe to anything.
 */
export function publicVapidKey(): string | null {
  return vapid("VAPID_PUBLIC_KEY");
}

export { removePushSubscription, savePushSubscription } from "./push-subscriptions";
