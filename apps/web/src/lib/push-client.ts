/**
 * Evening reminders on this device, as the browser and `/api/push` see them.
 *
 * Everything the reminders switch does that is not drawing a state: whether
 * this browser can receive a push at all, asking for permission, subscribing
 * with the server's key, telling the server, and taking it all back. The
 * switch (`features/identity/push-toggle.tsx`) holds the state these answer
 * with and nothing else.
 *
 * "On" is said only once the server has the subscription. The browser holding
 * one proves nothing: the request registering it may have failed, or the
 * endpoint may belong to another account on a shared phone.
 */

/** A refusal the server gave, as a catalogue key and its arguments. */
export interface PushRefusal {
  readonly key: string;
  readonly params?: Record<string, string | number>;
}

/** Where this device stands before anyone taps. */
export type PushSupport = "unsupported" | "installFirst" | "blocked" | "ready";

/** What subscribing came to. */
export type SubscribeOutcome =
  | { readonly status: "enabled" }
  /** Permission refused for good, in this browser's settings. */
  | { readonly status: "blocked" }
  /** Not now: the prompt dismissed, or a refusal to show. */
  | { readonly status: "available"; readonly refusal?: PushRefusal }
  /** The server has no key to subscribe with. */
  | { readonly status: "unsupported" };

/** The server's word for an endpoint another account on this phone registered. */
const ENDPOINT_TAKEN = "settings.pushEndpointTaken";

/** What is said when nothing more precise can be. */
const FAILED: PushRefusal = { key: "notifications.failed" };

/**
 * An iPhone or iPad whose browser is showing this page as a page.
 *
 * Web Push exists there only once the application is on the home screen: in a
 * Safari tab `PushManager` is simply absent, which read as "this device does
 * not support notifications" — untrue, and with nothing to do about it. An
 * iPad presents itself as a Macintosh; the touch points give it away.
 */
function needsInstallForPush(): boolean {
  const agent = navigator.userAgent;
  const apple =
    /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  const installed =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return apple && !installed;
}

/** Whether this browser can receive reminders, before permission is asked for. */
export function pushSupport(): PushSupport {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return needsInstallForPush() ? "installFirst" : "unsupported";
  }
  return Notification.permission === "denied" ? "blocked" : "ready";
}

/**
 * Decodes the base64url VAPID key into the byte buffer `pushManager` expects.
 * Backed by its own ArrayBuffer, since the API will not take a view that might
 * be sharing memory.
 */
export function decodeVapidKey(base64: string): ArrayBuffer {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return buffer;
}

/** Tells the server about a subscription: null once it has it, or its refusal. */
async function register(subscription: PushSubscription): Promise<PushRefusal | null> {
  const response = await fetch("/api/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  });
  if (response.ok) return null;
  const body = (await response.json().catch(() => ({}))) as {
    messageKey?: unknown;
    params?: Record<string, string | number>;
  };
  return {
    key: typeof body.messageKey === "string" ? body.messageKey : FAILED.key,
    ...(body.params ? { params: body.params } : {}),
  };
}

/**
 * Whether reminders reach this account on this device, asked on first paint.
 *
 * A subscription the browser holds is told to the server again, quietly: the
 * server may never have had it, or have dropped it as this account's oldest
 * device. "On" only once that POST succeeds. A refusal (including an endpoint
 * another account registered), or a network that never answered, is "off" —
 * the browser holding a subscription proves nothing by itself.
 */
export async function currentReminders(): Promise<"enabled" | "available"> {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return "available";
  try {
    const refused = await register(subscription);
    return refused ? "available" : "enabled";
  } catch {
    return "available";
  }
}

/**
 * Turns reminders on, from a tap: permission, the server's key, a
 * subscription, and the server told. Never left subscribed in the browser
 * with nothing on the server behind it.
 */
export async function subscribeToReminders(): Promise<SubscribeOutcome> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return permission === "denied" ? { status: "blocked" } : { status: "available" };
    }

    const response = await fetch("/api/push");
    const { publicKey } = (await response.json().catch(() => ({}))) as {
      publicKey?: string | null;
    };
    if (!response.ok || !publicKey) return { status: "unsupported" };

    const registration = await navigator.serviceWorker.ready;
    const options = { userVisibleOnly: true, applicationServerKey: decodeVapidKey(publicKey) };
    let subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe(options));

    let refused = await register(subscription);
    if (refused?.key === ENDPOINT_TAKEN) {
      // This browser's endpoint was registered by another account on this
      // phone. A new subscription is a new endpoint, and this account's own.
      await subscription.unsubscribe();
      subscription = await registration.pushManager.subscribe(options);
      refused = await register(subscription);
    }
    if (refused) {
      await subscription.unsubscribe().catch(() => false);
      return { status: "available", refusal: refused };
    }
    return { status: "enabled" };
  } catch {
    return { status: "available", refusal: FAILED };
  }
}

/**
 * Turns reminders off. The server first, so it stops sending; the browser's
 * own unsubscribe then makes the endpoint dead even if that request never
 * arrived, and the next reminder sent to it removes it on the server's side.
 * Null once off; a refusal when the browser could not be asked, and reminders
 * are still on.
 */
export async function unsubscribeFromReminders(): Promise<PushRefusal | null> {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return null;
    await fetch("/api/push", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => undefined);
    await subscription.unsubscribe();
    return null;
  } catch {
    return FAILED;
  }
}
