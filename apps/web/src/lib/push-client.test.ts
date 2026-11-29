import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  currentReminders,
  decodeVapidKey,
  pushSupport,
  subscribeToReminders,
  unsubscribeFromReminders,
} from "./push-client";

/**
 * The reminders switch's dealings with the browser and `/api/push`.
 *
 * What is proven is the rule the switch states: "on" only once the server
 * has the subscription, never subscribed in the browser with nothing on the
 * server behind it, and an endpoint another account registered on a shared
 * phone replaced by one of this account's own.
 */

const KEY = "BPq2-_Aw"; // base64url, no padding: bytes 04 fa b6 fb f0 30

/** A browser subscription that remembers being let go. */
function subscription(endpoint: string) {
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: vi.fn(async () => true),
  };
}

type Subscription = ReturnType<typeof subscription>;

/** A push-capable browser: permission as given, one subscription held or none. */
function browser({
  permission = "default" as NotificationPermission,
  answer = "granted" as NotificationPermission,
  held = null as Subscription | null,
  fresh = [subscription("https://push.example/fresh")] as Subscription[],
} = {}) {
  const pushManager = {
    getSubscription: vi.fn(async () => held),
    subscribe: vi.fn(async () => fresh.shift() ?? subscription("https://push.example/later")),
  };
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
    maxTouchPoints: 0,
    serviceWorker: { ready: Promise.resolve({ pushManager }) },
  });
  vi.stubGlobal("window", { PushManager: class {}, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("Notification", {
    permission,
    requestPermission: vi.fn(async () => answer),
  });
  return pushManager;
}

/** `/api/push`, answering each POST in turn; the log of what reached it. */
function server({
  publicKey = KEY as string | null,
  posts = [] as { status: number; body?: unknown }[],
} = {}) {
  const log: { method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      log.push({ method, body: init?.body ? JSON.parse(init.body as string) : null });
      if (method === "GET") return Response.json({ publicKey });
      if (method === "DELETE") return Response.json({ ok: true });
      const reply = posts.shift() ?? { status: 200, body: { ok: true } };
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
    }),
  );
  return log;
}

const TAKEN = { status: 409, body: { code: "CONFLICT", messageKey: "settings.pushEndpointTaken" } };

beforeEach(() => {
  vi.stubGlobal("navigator", {});
});

describe("decodeVapidKey", () => {
  it("reads base64url without padding into a buffer of its own", () => {
    const buffer = decodeVapidKey(KEY);
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(buffer)]).toEqual([0x04, 0xfa, 0xb6, 0xfb, 0xf0, 0x30]);
  });
});

describe("pushSupport", () => {
  it("is ready where the browser can push and has not been told no", () => {
    browser();
    expect(pushSupport()).toBe("ready");
  });

  it("is blocked once permission was refused for good", () => {
    browser({ permission: "denied" });
    expect(pushSupport()).toBe("blocked");
  });

  it("asks an iPhone to install the app first, rather than calling it unsupported", () => {
    vi.stubGlobal("navigator", { userAgent: "iPhone", maxTouchPoints: 5 });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(pushSupport()).toBe("installFirst");

    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
    expect(pushSupport()).toBe("unsupported");
  });
});

describe("currentReminders", () => {
  it("is on when the server takes the subscription the browser holds, told again", async () => {
    browser({ held: subscription("https://push.example/mine") });
    const log = server();
    expect(await currentReminders()).toBe("enabled");
    expect(log).toEqual([
      { method: "POST", body: expect.objectContaining({ endpoint: "https://push.example/mine" }) },
    ]);
  });

  it("is off when the browser holds nothing, or another account's endpoint", async () => {
    browser();
    expect(await currentReminders()).toBe("available");

    browser({ held: subscription("https://push.example/theirs") });
    server({ posts: [TAKEN] });
    expect(await currentReminders()).toBe("available");
  });

  it("is off when the server refuses for any other reason, or the network never answers", async () => {
    browser({ held: subscription("https://push.example/mine") });
    server({ posts: [{ status: 422, body: { messageKey: "errors.INVALID_INPUT" } }] });
    expect(await currentReminders()).toBe("available");

    browser({ held: subscription("https://push.example/mine") });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    expect(await currentReminders()).toBe("available");
  });
});

describe("subscribeToReminders", () => {
  it("is on once the server has the new subscription", async () => {
    const push = browser();
    const log = server();
    expect(await subscribeToReminders()).toEqual({ status: "enabled" });
    expect(push.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(ArrayBuffer),
    });
    expect(log.map((entry) => entry.method)).toEqual(["GET", "POST"]);
  });

  it("follows the permission prompt's answer, and asks the server nothing without it", async () => {
    browser({ answer: "denied" });
    const log = server();
    expect(await subscribeToReminders()).toEqual({ status: "blocked" });

    browser({ answer: "default" });
    expect(await subscribeToReminders()).toEqual({ status: "available" });
    expect(log).toEqual([]);
  });

  it("says unsupported when the server has no key to subscribe with", async () => {
    browser();
    server({ publicKey: null });
    expect(await subscribeToReminders()).toEqual({ status: "unsupported" });
  });

  it("replaces an endpoint another account registered with one of its own", async () => {
    const theirs = subscription("https://push.example/theirs");
    const push = browser({ held: theirs, fresh: [subscription("https://push.example/mine")] });
    const log = server({ posts: [TAKEN] });

    expect(await subscribeToReminders()).toEqual({ status: "enabled" });
    expect(theirs.unsubscribe).toHaveBeenCalled();
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    expect(log.filter((entry) => entry.method === "POST").map((entry) => entry.body)).toEqual([
      expect.objectContaining({ endpoint: "https://push.example/theirs" }),
      expect.objectContaining({ endpoint: "https://push.example/mine" }),
    ]);
  });

  it("is never left subscribed in the browser when the server refuses", async () => {
    const mine = subscription("https://push.example/mine");
    browser({ fresh: [mine] });
    server({ posts: [{ status: 422, body: { messageKey: "errors.INVALID_INPUT" } }] });

    expect(await subscribeToReminders()).toEqual({
      status: "available",
      refusal: { key: "errors.INVALID_INPUT" },
    });
    expect(mine.unsubscribe).toHaveBeenCalled();
  });

  it("says it failed when the network does", async () => {
    browser();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    expect(await subscribeToReminders()).toEqual({
      status: "available",
      refusal: { key: "notifications.failed" },
    });
  });
});

describe("unsubscribeFromReminders", () => {
  it("tells the server first, then lets the browser's subscription go", async () => {
    const mine = subscription("https://push.example/mine");
    browser({ held: mine });
    const log = server();

    expect(await unsubscribeFromReminders()).toBeNull();
    expect(log).toEqual([{ method: "DELETE", body: { endpoint: "https://push.example/mine" } }]);
    expect(mine.unsubscribe).toHaveBeenCalled();
  });

  it("still lets the browser's subscription go when the server cannot be reached", async () => {
    const mine = subscription("https://push.example/mine");
    browser({ held: mine });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );

    expect(await unsubscribeFromReminders()).toBeNull();
    expect(mine.unsubscribe).toHaveBeenCalled();
  });

  it("says reminders are still on when the browser cannot let go", async () => {
    const stuck = subscription("https://push.example/mine");
    stuck.unsubscribe.mockRejectedValue(new Error("InvalidStateError"));
    browser({ held: stuck });
    server();
    expect(await unsubscribeFromReminders()).toEqual({ key: "notifications.failed" });
  });
});
