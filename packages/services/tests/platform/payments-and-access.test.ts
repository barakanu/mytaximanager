import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterFleet } from "@mtm/database";
import { FleetStatus } from "@mtm/domain";
import { declarePayment } from "../../src/billing/subscription";
import { signupFleet } from "../../src/identity/signup";
import { extendTrial, reopenFleet, suspendFleet } from "../../src/platform/access";
import {
  confirmPayment,
  recordPayment,
  rejectPayment,
  voidPayment,
} from "../../src/platform/payments";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import {
  asOwner,
  createManager,
  giveBillingAddress,
  createPlatformOperator,
  db,
  literal,
  resetDatabase,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * What an operator does from the console: payments recorded, confirmed,
 * rejected and voided, trials extended, writing suspended and reopened —
 * each on the fleet's trail, each refused to anyone else.
 */

const TODAY = new Date("2026-10-16T10:00:00.000Z");
const figures = {
  amount: 12_500,
  months: 1,
  plan: "PRO",
  method: "MOBILE_MONEY",
  paidOn: "2026-10-15",
} as const;

let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  useEmailTransportForTests(mailbox.transport());
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEmailTransportForTests();
});

async function trialFleet(username: string) {
  const opened = await signupFleet(
    {
      name: "Owner",
      fleetName: `Fleet ${username}`,
      username,
      email: `${username}@example.test`,
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XAF",
    },
    new Date("2026-10-10T10:00:00.000Z"),
  );
  await giveBillingAddress(opened.fleetId);
  const actor = { id: opened.userId, fleetId: opened.fleetId, role: "MANAGER" as const };
  return { ...opened, actor };
}

async function fleetRow(fleetId: string) {
  enterFleet(fleetId);
  return db.fleet.findUniqueOrThrow({ where: { id: fleetId } });
}

describe("recordPayment", () => {
  it("confirms at once, numbers the receipt and opens writing after the trial", async () => {
    const { fleetId } = await trialFleet("record-trial");
    const operator = await createPlatformOperator();
    const { id, coversThrough } = await recordPayment(operator.id, fleetId, figures, TODAY);
    // Trial ends 2026-11-09: the month begins there, nothing is lost.
    expect(coversThrough).toBe("2026-12-08");
    const fleet = await fleetRow(fleetId);
    expect(fleet.status).toBe(FleetStatus.ACTIVE);
    expect(fleet.paidThroughOn?.toISOString().slice(0, 10)).toBe("2026-12-08");
    // The trial's end is kept as history.
    expect(fleet.trialEndsAt).not.toBeNull();
    const payment = await db.subscriptionPayment.findUniqueOrThrow({ where: { id } });
    expect(payment).toMatchObject({
      status: "CONFIRMED",
      currencyCode: "XAF",
      receiptNumber: "FAC-2026-0001",
      decidedById: operator.id,
    });
    expect(payment.coversFrom?.toISOString().slice(0, 10)).toBe("2026-11-09");

    const second = await recordPayment(operator.id, fleetId, { ...figures, months: 3 }, TODAY);
    expect(second.coversThrough).toBe("2027-03-08");
    const numbered = await db.subscriptionPayment.findUniqueOrThrow({ where: { id: second.id } });
    expect(numbered.receiptNumber).toBe("FAC-2026-0002");
  });

  it("writes to the fleet's managers in their own language", async () => {
    const { fleetId } = await trialFleet("record-mail");
    const operator = await createPlatformOperator();
    await recordPayment(operator.id, fleetId, figures, TODAY);
    // The welcome came first; the payment's mail carries the receipt.
    const mails = mailbox
      .to("record-mail@example.test")
      .filter((mail) => mail.text.includes("/billing/receipts/"));
    expect(mails).toHaveLength(1);
  });

  it("refuses figures that do not add up", async () => {
    const { fleetId } = await trialFleet("record-figures");
    const operator = await createPlatformOperator();
    await expect(
      recordPayment(operator.id, fleetId, { ...figures, amount: 0 }, TODAY),
    ).rejects.toMatchObject({
      messageKey: "validation.amountPositive",
    });
    await expect(
      recordPayment(operator.id, fleetId, { ...figures, months: 37 }, TODAY),
    ).rejects.toMatchObject({
      messageKey: "billing.monthsRange",
    });
    await expect(
      recordPayment(operator.id, fleetId, { ...figures, paidOn: "2026-10-17" }, TODAY),
    ).rejects.toMatchObject({ messageKey: "billing.paidOnInFuture" });
  });

  it("is an operator's alone", async () => {
    const { fleetId, actor } = await trialFleet("record-refused");
    await expect(recordPayment(actor.id, fleetId, figures, TODAY)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    const manager = await createManager();
    await expect(recordPayment(manager.id, fleetId, figures, TODAY)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("refuses until the fleet has a billing address for the invoice", async () => {
    const { fleetId } = await trialFleet("record-address");
    const operator = await createPlatformOperator();
    await asOwner(`UPDATE fleets SET "billingAddress" = NULL WHERE id = ${literal(fleetId)}`);
    await expect(recordPayment(operator.id, fleetId, figures, TODAY)).rejects.toMatchObject({
      messageKey: "billing.needBillingAddress",
    });
  });

  it("stops at once for an operator whose account was deactivated", async () => {
    const { fleetId } = await trialFleet("record-deactivated");
    const operator = await createPlatformOperator();
    await asOwner(`UPDATE users SET "isActive" = false WHERE id = ${literal(operator.id)}`);
    await expect(recordPayment(operator.id, fleetId, figures, TODAY)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

describe("a declared payment", () => {
  it("is confirmed with the figures that arrived", async () => {
    const { fleetId, actor } = await trialFleet("confirm");
    const operator = await createPlatformOperator();
    const { id } = await declarePayment(actor, { ...figures, payerReference: "TX-1" }, TODAY);
    await confirmPayment(
      operator.id,
      fleetId,
      id,
      { ...figures, amount: 37_500, months: 3 },
      TODAY,
    );
    const payment = await db.subscriptionPayment.findUniqueOrThrow({ where: { id } });
    expect(payment).toMatchObject({
      status: "CONFIRMED",
      amount: 37_500,
      months: 3,
      payerReference: "TX-1",
    });
    expect((await fleetRow(fleetId)).status).toBe(FleetStatus.ACTIVE);
    await expect(confirmPayment(operator.id, fleetId, id, figures, TODAY)).rejects.toMatchObject({
      messageKey: "billing.paymentAlreadyDecided",
    });
  });

  it("is turned down with a reason the managers read", async () => {
    const { fleetId, actor } = await trialFleet("reject");
    const operator = await createPlatformOperator();
    const { id } = await declarePayment(actor, figures, TODAY);
    await expect(rejectPayment(operator.id, fleetId, id, "  ", TODAY)).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    await rejectPayment(operator.id, fleetId, id, "No transfer with this reference", TODAY);
    const payment = await db.subscriptionPayment.findUniqueOrThrow({ where: { id } });
    expect(payment).toMatchObject({ status: "REJECTED", note: "No transfer with this reference" });
    expect((await fleetRow(fleetId)).status).toBe(FleetStatus.TRIAL);
    expect(mailbox.to("reject@example.test").at(-1)?.text).toContain(
      "No transfer with this reference",
    );
    await expect(rejectPayment(operator.id, fleetId, id, "again", TODAY)).rejects.toMatchObject({
      messageKey: "billing.paymentAlreadyDecided",
    });
  });

  it("is not found in another fleet", async () => {
    const first = await trialFleet("cross-a");
    const second = await trialFleet("cross-b");
    const operator = await createPlatformOperator();
    const { id } = await declarePayment(first.actor, figures, TODAY);
    await expect(
      confirmPayment(operator.id, second.fleetId, id, figures, TODAY),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("voidPayment", () => {
  it("cancels a confirmed payment and takes back the days it set", async () => {
    const { fleetId } = await trialFleet("void");
    const operator = await createPlatformOperator();
    const first = await recordPayment(operator.id, fleetId, figures, TODAY);
    const second = await recordPayment(operator.id, fleetId, figures, TODAY);
    await voidPayment(operator.id, fleetId, second.id, "Counted twice");
    const fleet = await fleetRow(fleetId);
    expect(fleet.paidThroughOn?.toISOString().slice(0, 10)).toBe(first.coversThrough);
    const voided = await db.subscriptionPayment.findUniqueOrThrow({ where: { id: second.id } });
    expect(voided).toMatchObject({ status: "VOIDED", note: "Counted twice" });
    expect(voided.receiptNumber).toMatch(/^FAC-2026-\d{4}$/);
    expect(voided.creditNoteNumber).toMatch(/^AVO-2026-\d{4}$/);
    await expect(voidPayment(operator.id, fleetId, second.id, "again")).rejects.toMatchObject({
      messageKey: "billing.paymentNotConfirmed",
    });
  });

  it("leaves the paid-through day alone when a later payment set it", async () => {
    const { fleetId } = await trialFleet("void-older");
    const operator = await createPlatformOperator();
    const first = await recordPayment(operator.id, fleetId, figures, TODAY);
    const second = await recordPayment(operator.id, fleetId, figures, TODAY);
    await voidPayment(operator.id, fleetId, first.id, "Wrong fleet");
    const fleet = await fleetRow(fleetId);
    expect(fleet.paidThroughOn?.toISOString().slice(0, 10)).toBe(second.coversThrough);
  });
});

describe("access", () => {
  it("extends a trial from its end, and only a trial", async () => {
    const { fleetId } = await trialFleet("extend");
    const operator = await createPlatformOperator();
    const before = (await fleetRow(fleetId)).trialEndsAt!;
    const { trialEndsAt } = await extendTrial(operator.id, fleetId, 14, TODAY);
    expect(trialEndsAt.getTime() - before.getTime()).toBe(14 * 86_400_000);
    expect(mailbox.to("extend@example.test").at(-1)?.subject).toContain("Fleet extend");
    await expect(extendTrial(operator.id, fleetId, 0, TODAY)).rejects.toMatchObject({
      messageKey: "billing.extensionRange",
    });
    await recordPayment(operator.id, fleetId, figures, TODAY);
    await expect(extendTrial(operator.id, fleetId, 7, TODAY)).rejects.toMatchObject({
      messageKey: "billing.notOnTrial",
    });
  });

  it("extends a trial that has run out from today", async () => {
    const { fleetId } = await trialFleet("extend-late");
    const operator = await createPlatformOperator();
    const later = new Date("2026-12-01T10:00:00.000Z");
    const { trialEndsAt } = await extendTrial(operator.id, fleetId, 7, later);
    expect(trialEndsAt.toISOString()).toBe("2026-12-08T10:00:00.000Z");
  });

  it("suspends and reopens to the trial a fleet that never paid, or to its paid period", async () => {
    const trial = await trialFleet("suspend-trial");
    const paid = await trialFleet("suspend-paid");
    const operator = await createPlatformOperator();
    await recordPayment(operator.id, paid.fleetId, figures, TODAY);
    for (const fleetId of [trial.fleetId, paid.fleetId]) {
      await suspendFleet(operator.id, fleetId);
      expect((await fleetRow(fleetId)).status).toBe(FleetStatus.SUSPENDED);
      // Twice is once.
      await suspendFleet(operator.id, fleetId);
      await reopenFleet(operator.id, fleetId);
    }
    expect((await fleetRow(trial.fleetId)).status).toBe(FleetStatus.TRIAL);
    expect((await fleetRow(paid.fleetId)).status).toBe(FleetStatus.ACTIVE);
    await expect(reopenFleet(operator.id, paid.fleetId)).rejects.toMatchObject({
      messageKey: "billing.notSuspended",
    });
    enterFleet(trial.fleetId);
    const reasons = await db.auditEvent.findMany({
      where: { entityType: "Fleet", entityId: trial.fleetId, actorId: operator.id },
      select: { reason: true },
    });
    expect(reasons.map((row) => row.reason)).toEqual(
      expect.arrayContaining(["system:fleetSuspended", "system:fleetReopened"]),
    );
  });

  it("names no fleet that is not there", async () => {
    const operator = await createPlatformOperator();
    await expect(
      suspendFleet(operator.id, "00000000-0000-7000-8000-000000000099"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
