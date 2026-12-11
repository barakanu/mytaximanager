import { afterAll, describe, expect, it, vi } from "vitest";
import { publicVapidKey, pushToUser, usePushSenderForTests } from "../../src/notifications/push";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * Push is optional: without keys the application runs, simply without nudges.
 * The environment is stubbed, never assigned, and the VAPID cache is reset
 * after every test (`tests/support/reset-module-state.ts`).
 */

describe("publicVapidKey", () => {
  it("returns null when push is not configured", () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", undefined);
    expect(publicVapidKey()).toBeNull();
  });

  it("returns null for a variable set to nothing, as for an unset one", () => {
    // `.env.example` ships the key as an empty string: handed to a browser, an
    // empty key subscribes to nothing and says nothing about why.
    vi.stubEnv("VAPID_PUBLIC_KEY", "");
    expect(publicVapidKey()).toBeNull();
    vi.stubEnv("VAPID_PUBLIC_KEY", "  ");
    expect(publicVapidKey()).toBeNull();
  });

  it("returns the public key when present", () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "test-public-key");
    expect(publicVapidKey()).toBe("test-public-key");
  });
});

describe("pushToUser", () => {
  it("skips cleanly when VAPID keys are missing", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", undefined);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    vi.stubEnv("VAPID_SUBJECT", undefined);
    await expect(pushToUser("user-id", { title: "Hi", body: "There" })).resolves.toEqual({
      sent: 0,
      removed: 0,
      failed: 0,
      skipped: true,
    });
  });
});

describe("pushToUser, to the devices an account registered", () => {
  afterAll(async () => {});

  it("forgets a device the push service says is gone, and keeps one that may come back", async () => {
    await resetDatabase();
    const manager = await createUser({ role: "MANAGER" });
    for (const device of ["uninstalled", "expired", "busy", "fine"]) {
      await db.pushSubscription.create({
        data: {
          userId: manager.id,
          endpoint: `https://push.example.com/${device}`,
          p256dh: "k",
          auth: "a",
        },
      });
    }
    // 404 and 410 are a browser that dropped the subscription; anything else
    // — a timeout, a 5xx — may pass, and the row stays for the next attempt.
    const statusOf: Record<string, number> = { uninstalled: 404, expired: 410, busy: 503 };
    usePushSenderForTests(async (subscription) => {
      const status = statusOf[subscription.endpoint.split("/").at(-1)!];
      if (status) throw Object.assign(new Error("refused"), { statusCode: status });
    });

    await expect(pushToUser(manager.id, { title: "Hi", body: "There" })).resolves.toEqual({
      sent: 1,
      removed: 2,
      failed: 1,
      skipped: false,
    });
    const kept = await db.pushSubscription.findMany({ select: { endpoint: true } });
    expect(kept.map((row) => row.endpoint).sort()).toEqual([
      "https://push.example.com/busy",
      "https://push.example.com/fine",
    ]);
  });
});
