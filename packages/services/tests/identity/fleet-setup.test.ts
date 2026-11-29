import { beforeEach, describe, expect, it } from "vitest";
import { runWithFleet } from "@mtm/database";
import { fleetSetupProgress, nextRequiredSetupStep } from "../../src/identity/fleet-setup";
import { createInvitation } from "../../src/identity/invitations";
import { signupFleet } from "../../src/identity/signup";
import { asOwner, db, literal, resetDatabase } from "../support/helpers";

beforeEach(resetDatabase);

async function newFleet(username: string) {
  return signupFleet({
    name: "Ada",
    fleetName: "Setup cabs",
    username,
    email: `${username}@example.test`,
    password: "correct-horse-battery-staple",
    timeZone: "UTC",
    currencyCode: "XOF",
  });
}

describe("fleetSetupProgress", () => {
  it("counts seeded operating terms as done on a brand-new signup fleet", async () => {
    const opened = await newFleet("setup-fleet");
    await runWithFleet(opened.fleetId, async () => {
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({
        operation: true,
        motorcycle: false,
        driver: false,
        booksStart: false,
        billingAddress: false,
        opening: false,
        capital: false,
        team: false,
        pin: false,
        notifications: false,
        papers: false,
        complete: false,
        done: 1,
        total: 3,
        extrasDone: 0,
        extrasTotal: 8,
      });
      expect(nextRequiredSetupStep(progress)).toBe("motorcycle");
    });
  });

  it("counts an invitation as the team step, which never holds back completion", async () => {
    const opened = await newFleet("setup-team");
    await runWithFleet(opened.fleetId, async () => {
      await createInvitation(
        { id: opened.userId, fleetId: opened.fleetId, role: "MANAGER" },
        "PARTNER",
      );
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({ team: true, done: 1, extrasDone: 1, complete: false });
    });
  });

  it("counts a push subscription as the notifications step", async () => {
    const opened = await newFleet("setup-push");
    await runWithFleet(opened.fleetId, async () => {
      await db.pushSubscription.create({
        data: {
          userId: opened.userId,
          endpoint: "https://push.example.test/setup",
          p256dh: "dGVzdA",
          auth: "dGVzdA",
        },
      });
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({
        notifications: true,
        done: 1,
        extrasDone: 1,
        complete: false,
      });
    });
  });

  it("counts a first day moved earlier than opening as the books-start step", async () => {
    const opened = await newFleet("setup-books");
    await runWithFleet(opened.fleetId, async () => {
      await db.operation.update({
        where: { fleetId: opened.fleetId },
        data: { activityStartsOn: new Date("2026-09-01T00:00:00.000Z") },
      });
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({ booksStart: true, done: 1, extrasDone: 1, complete: false });
    });
  });

  it("counts a billing address as its own optional step", async () => {
    const opened = await newFleet("setup-address");
    await runWithFleet(opened.fleetId, async () => {
      await asOwner(
        `UPDATE fleets SET "billingAddress" = ${literal("1 Rue Example")} WHERE id = ${literal(opened.fleetId)}`,
      );
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({
        billingAddress: true,
        done: 1,
        extrasDone: 1,
        complete: false,
      });
    });
  });

  it("is complete once a motorcycle in service and a driver exist", async () => {
    const opened = await newFleet("setup-done");
    await runWithFleet(opened.fleetId, async () => {
      const firstDay = (
        await db.operation.findUniqueOrThrow({ where: { fleetId: opened.fleetId } })
      ).activityStartsOn;
      await db.motorcycle.create({
        data: {
          fleetId: opened.fleetId,
          number: 1,
          make: "Test",
          acquiredOn: firstDay,
          enteredServiceOn: firstDay,
          purchasePrice: 1,
          terms: {
            create: {
              fleet: { connect: { id: opened.fleetId } },
              startsOn: firstDay,
              dailyTarget: 1,
              maintenanceShare: 0,
            },
          },
        },
      });
      await db.driver.create({
        data: { fleetId: opened.fleetId, name: "Driver", joinedOn: firstDay },
      });
      await asOwner(`UPDATE users SET "pinHash" = 'set' WHERE id = ${literal(opened.userId)}`);
      const progress = await fleetSetupProgress(opened.fleetId, opened.userId);
      expect(progress).toMatchObject({
        operation: true,
        motorcycle: true,
        driver: true,
        booksStart: false,
        billingAddress: false,
        opening: false,
        capital: false,
        team: false,
        pin: true,
        // Neither the motorcycle's insurance nor the driver's licence is known yet.
        papers: false,
        complete: true,
        done: 3,
        total: 3,
        extrasDone: 1,
      });
    });
  });

  it("counts the papers once every motorcycle on the road and every driver carries a known term", async () => {
    const opened = await newFleet("setup-papers");
    await runWithFleet(opened.fleetId, async () => {
      const firstDay = (
        await db.operation.findUniqueOrThrow({ where: { fleetId: opened.fleetId } })
      ).activityStartsOn;
      const motorcycle = await db.motorcycle.create({
        data: {
          fleetId: opened.fleetId,
          number: 1,
          make: "Test",
          acquiredOn: firstDay,
          enteredServiceOn: firstDay,
          purchasePrice: 1,
          terms: {
            create: {
              fleet: { connect: { id: opened.fleetId } },
              startsOn: firstDay,
              dailyTarget: 1,
              maintenanceShare: 0,
            },
          },
        },
      });
      const driver = await db.driver.create({
        data: { fleetId: opened.fleetId, name: "Driver", joinedOn: firstDay },
      });
      const later = new Date(firstDay.getTime() + 365 * 86_400_000);
      await db.motorcyclePaper.create({
        data: {
          fleetId: opened.fleetId,
          motorcycleId: motorcycle.id,
          kind: "INSURANCE",
          issuedOn: firstDay,
          expiresOn: later,
        },
      });
      expect((await fleetSetupProgress(opened.fleetId, opened.userId)).papers).toBe(false);
      await db.driverPaper.create({
        data: {
          fleetId: opened.fleetId,
          driverId: driver.id,
          kind: "LICENCE",
          issuedOn: firstDay,
          expiresOn: later,
        },
      });
      expect((await fleetSetupProgress(opened.fleetId, opened.userId)).papers).toBe(true);
    });
  });
});
