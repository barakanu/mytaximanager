import { beforeEach, describe, expect, it } from "vitest";
import { purgeOldNotificationDeliveries } from "../../src/notifications/delivery";
import { createUser, db, resetDatabase } from "../support/helpers";

/**
 * The record of who a job has reached, which a retry reads to skip them.
 *
 * Kept long enough for any retry to ask (the digest, the latest job, gives up
 * after three days), and held by the database to the channels something
 * actually sends on.
 */

beforeEach(resetDatabase);

describe("the delivery record", () => {
  it("is forgotten after five weeks, long after any retry could ask", async () => {
    const manager = await createUser({ role: "MANAGER" });
    const now = new Date("2026-10-20T12:00:00Z");
    await db.notificationDelivery.createMany({
      data: [
        {
          jobName: "weekly-digest",
          forDay: new Date("2026-09-07T00:00:00Z"),
          userId: manager.id,
          channel: "EMAIL",
          deliveredAt: new Date("2026-09-14T07:00:00Z"),
        },
        {
          jobName: "weekly-digest",
          forDay: new Date("2026-10-12T00:00:00Z"),
          userId: manager.id,
          channel: "EMAIL",
          deliveredAt: new Date("2026-10-19T07:00:00Z"),
        },
      ],
    });

    expect(await purgeOldNotificationDeliveries(now)).toBe(1);
    expect(await db.notificationDelivery.count()).toBe(1);
  });

  it("refuses a channel nothing sends on", async () => {
    const manager = await createUser({ role: "MANAGER" });
    await expect(
      db.$executeRaw`
        INSERT INTO notification_deliveries ("jobName", "forDay", "userId", channel)
        VALUES ('weekly-digest', '2026-09-07', ${manager.id}::uuid, 'PIGEON')
      `,
    ).rejects.toThrow(/notification_deliveries_channel_known/);
  });
});
