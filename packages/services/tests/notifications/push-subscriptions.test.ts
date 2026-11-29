import { beforeEach, describe, expect, it } from "vitest";
import {
  PUSH_SUBSCRIPTIONS_PER_USER,
  removePushSubscription,
  savePushSubscription,
} from "../../src/notifications/push-subscriptions";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * Which devices an account is nudged on.
 *
 * Registering one is not a money write, but it is a write against an account,
 * and both of its rules are about somebody else's phone: an endpoint belongs
 * to one browser and cannot be taken over, and an account cannot register
 * devices without limit. Both are asserted against the real database, because
 * both are enforced by a query.
 */

beforeEach(resetDatabase);

describe("savePushSubscription", () => {
  it("refuses to steal another account's endpoint", async () => {
    const [a, b] = [await createUser({ role: "MANAGER" }), await createUser({ role: "PARTNER" })];
    await savePushSubscription(a, {
      endpoint: "https://push.example.com/shared",
      p256dh: "1",
      auth: "1",
    });
    await expect(
      savePushSubscription(b, {
        endpoint: "https://push.example.com/shared",
        p256dh: "2",
        auth: "2",
      }),
    ).rejects.toMatchObject({ messageKey: "settings.pushEndpointTaken" });
  });

  it("refuses the endpoint to the second of two accounts claiming it at once", async () => {
    // Both find it free; the unique index decides, and the loser is told in
    // the application's own sentence rather than failing with the driver's.
    const [a, b] = [await createUser({ role: "MANAGER" }), await createUser({ role: "PARTNER" })];
    const claims = await Promise.allSettled(
      [a, b].map((account) =>
        savePushSubscription(account, {
          endpoint: "https://push.example.com/contested",
          p256dh: "1",
          auth: "1",
        }),
      ),
    );

    expect(claims.filter((claim) => claim.status === "fulfilled")).toHaveLength(1);
    const [refused] = claims.filter((claim) => claim.status === "rejected");
    expect(refused?.reason).toMatchObject({ messageKey: "settings.pushEndpointTaken" });
    expect(await db.pushSubscription.count()).toBe(1);
  });

  it("registers one browser once, however many times it asks at once", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await Promise.all(
      Array.from({ length: 4 }, () =>
        savePushSubscription(manager, {
          endpoint: "https://push.example.com/eager",
          p256dh: "1",
          auth: "1",
        }),
      ),
    );
    expect(await db.pushSubscription.count({ where: { userId: manager.id } })).toBe(1);
  });

  it("keeps an account to a bounded number of devices, dropping the oldest", async () => {
    const manager = await createUser({ role: "MANAGER" });
    // Already at the limit, registered a day apart, oldest first.
    const start = Date.now() - 30 * 24 * 60 * 60 * 1000;
    for (let index = 0; index < PUSH_SUBSCRIPTIONS_PER_USER; index += 1) {
      await db.pushSubscription.create({
        data: {
          userId: manager.id,
          endpoint: `https://push.example.com/device-${index}`,
          p256dh: "1",
          auth: "1",
          createdAt: new Date(start + index * 24 * 60 * 60 * 1000),
        },
      });
    }

    // The oldest device registering again is refreshed, never dropped.
    await savePushSubscription(manager, {
      endpoint: "https://push.example.com/device-0",
      p256dh: "2",
      auth: "2",
    });
    // A new device takes the place of the oldest other one.
    await savePushSubscription(manager, {
      endpoint: "https://push.example.com/new-phone",
      p256dh: "1",
      auth: "1",
    });

    const endpoints = (
      await db.pushSubscription.findMany({
        where: { userId: manager.id },
        select: { endpoint: true },
      })
    ).map((row) => row.endpoint);
    expect(endpoints).toHaveLength(PUSH_SUBSCRIPTIONS_PER_USER);
    expect(endpoints).toContain("https://push.example.com/new-phone");
    expect(endpoints).toContain("https://push.example.com/device-0");
    expect(endpoints).not.toContain("https://push.example.com/device-1");
  });

  it("forgets one's own device, and cannot forget another account's", async () => {
    const [a, b] = [await createUser({ role: "MANAGER" }), await createUser({ role: "PARTNER" })];
    const endpoint = "https://push.example.com/mine";
    await savePushSubscription(a, { endpoint, p256dh: "1", auth: "1" });

    await removePushSubscription(b, endpoint);
    expect(await db.pushSubscription.count()).toBe(1);

    await removePushSubscription(a, endpoint);
    expect(await db.pushSubscription.count()).toBe(0);
  });
});
