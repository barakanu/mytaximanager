import { beforeEach, describe, expect, it } from "vitest";
import { runWithFleet } from "@mtm/database";
import { FleetStatus } from "@mtm/domain";
import { suspendFleet } from "../../src/platform/access";
import { recordPayment } from "../../src/platform/payments";
import { remindBilling } from "../../src/notifications/billing-reminders";
import { signupFleet } from "../../src/identity/signup";
import {
  asOwner,
  createPlatformOperator,
  db,
  giveBillingAddress,
  literal,
  resetDatabase,
} from "../support/helpers";

beforeEach(resetDatabase);

async function openTrialFleet(username: string) {
  const opened = await signupFleet({
    name: "Ada",
    fleetName: `Fleet ${username}`,
    username,
    email: `${username}@example.test`,
    password: "correct-horse-battery-staple",
    timeZone: "UTC",
    currencyCode: "XOF",
  });
  return opened;
}

async function setTrialEnds(fleetId: string, at: Date): Promise<void> {
  await asOwner(
    `UPDATE fleets SET "trialEndsAt" = ${literal(at.toISOString())}::timestamptz WHERE id = ${literal(fleetId)}`,
  );
}

async function setPaidThrough(fleetId: string, day: string): Promise<void> {
  await asOwner(
    `UPDATE fleets SET "paidThroughOn" = ${literal(day)}::date WHERE id = ${literal(fleetId)}`,
  );
}

describe("remindBilling", () => {
  it("is silent when the trial is not on a reminder day", async () => {
    const opened = await openTrialFleet("quiet-trial");
    await setTrialEnds(opened.fleetId, new Date(Date.now() + 10 * 86_400_000));
    await runWithFleet(opened.fleetId, async () => {
      const outcome = await remindBilling();
      expect(outcome.recipients).toBe(0);
      expect(outcome.details).toMatchObject({ silent: 1 });
    });
  });

  it("nudges on the trial end day", async () => {
    const opened = await openTrialFleet("trial-end-day");
    const now = new Date("2026-10-14T12:00:00.000Z");
    await setTrialEnds(opened.fleetId, new Date("2026-10-14T18:00:00.000Z"));
    await runWithFleet(opened.fleetId, async () => {
      const outcome = await remindBilling(undefined, now);
      expect(outcome.details).toMatchObject({ kind: "trial-ended", daysLeft: 0 });
    });
  });

  it("writes again three and ten days after the trial ran out", async () => {
    const opened = await openTrialFleet("trial-lapsed");
    await setTrialEnds(opened.fleetId, new Date("2026-10-11T12:00:00.000Z"));
    await runWithFleet(opened.fleetId, async () => {
      const three = await remindBilling(undefined, new Date("2026-10-14T12:00:00.000Z"));
      expect(three.details).toMatchObject({ kind: "trial-lapsed", daysLeft: -3 });
      const ten = await remindBilling(undefined, new Date("2026-10-21T12:00:00.000Z"));
      expect(ten.details).toMatchObject({ kind: "trial-lapsed", daysLeft: -10 });
      const between = await remindBilling(undefined, new Date("2026-10-17T12:00:00.000Z"));
      expect(between.details).toMatchObject({ silent: 1 });
    });
  });

  it("nudges three days before the trial ends", async () => {
    const opened = await openTrialFleet("trial-minus-3");
    const now = new Date("2026-10-14T12:00:00.000Z");
    await setTrialEnds(opened.fleetId, new Date("2026-10-17T12:00:00.000Z"));
    await runWithFleet(opened.fleetId, async () => {
      const outcome = await remindBilling(undefined, now);
      expect(outcome.details).toMatchObject({ kind: "trial-ending", daysLeft: 3 });
    });
  });

  it("nudges seven days before paid-through and on that day", async () => {
    const opened = await openTrialFleet("paid-through");
    const operator = await createPlatformOperator();
    await giveBillingAddress(opened.fleetId);
    await recordPayment(operator.id, opened.fleetId, {
      amount: 5_000,
      months: 1,
      plan: "ESSENTIAL",
      method: "CASH",
      paidOn: new Date().toISOString().slice(0, 10),
    });
    await setPaidThrough(opened.fleetId, "2026-10-21");
    const now = new Date("2026-10-14T12:00:00.000Z");
    await runWithFleet(opened.fleetId, async () => {
      const ending = await remindBilling(undefined, now);
      expect(ending.details).toMatchObject({ kind: "paid-ending", daysLeft: 7 });
    });

    await setPaidThrough(opened.fleetId, "2026-10-14");
    await runWithFleet(opened.fleetId, async () => {
      const ended = await remindBilling(undefined, now);
      expect(ended.details).toMatchObject({ kind: "paid-ended", daysLeft: 0 });
    });

    await setPaidThrough(opened.fleetId, "2026-10-11");
    await runWithFleet(opened.fleetId, async () => {
      const lapsed = await remindBilling(undefined, now);
      expect(lapsed.details).toMatchObject({ kind: "paid-lapsed", daysLeft: -3 });
    });
  });

  it("is silent for a suspended fleet", async () => {
    const opened = await openTrialFleet("suspended-billing");
    const operator = await createPlatformOperator();
    await suspendFleet(operator.id, opened.fleetId);
    await runWithFleet(opened.fleetId, async () => {
      const outcome = await remindBilling(undefined, new Date("2026-10-14T12:00:00.000Z"));
      expect(outcome.details).toMatchObject({ silent: 1 });
    });
  });

  it("records a payment and a suspension on the trail, with the operator as actor", async () => {
    const opened = await openTrialFleet("trail-fleet");
    const operator = await createPlatformOperator();
    await giveBillingAddress(opened.fleetId);
    await recordPayment(operator.id, opened.fleetId, {
      amount: 5_000,
      months: 1,
      plan: "ESSENTIAL",
      method: "CASH",
      paidOn: new Date().toISOString().slice(0, 10),
    });
    await runWithFleet(opened.fleetId, async () => {
      const activated = await db.auditEvent.findFirst({
        where: { entityId: opened.fleetId, action: "REACTIVATE" },
      });
      expect(activated).not.toBeNull();
      expect(activated?.entityType).toBe("Fleet");
      expect(activated?.actorId).toBe(operator.id);
    });

    await suspendFleet(operator.id, opened.fleetId);
    await runWithFleet(opened.fleetId, async () => {
      const fleet = await db.fleet.findUniqueOrThrow({ where: { id: opened.fleetId } });
      expect(fleet.status).toBe(FleetStatus.SUSPENDED);
      const suspended = await db.auditEvent.findFirst({
        where: { entityId: opened.fleetId, action: "DEACTIVATE" },
      });
      expect(suspended).not.toBeNull();
    });
  });
});
