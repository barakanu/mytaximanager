import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { fleetMayWrite } from "../../src/billing/fleet-access";
import {
  declarePayment,
  paymentReceipt,
  subscriptionView,
  withdrawDeclaredPayment,
} from "../../src/billing/subscription";
import { suspendFleet } from "../../src/platform/access";
import { recordPayment } from "../../src/platform/payments";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import {
  asOwner,
  createManager,
  giveBillingAddress,
  createMotorcycle,
  createPartner,
  createPlatformOperator,
  literal,
  resetDatabase,
  setPlatformProfile,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/** A fleet's subscription as its people read it, and the payment its managers declare. */

const NOW = new Date("2026-10-16T10:00:00.000Z");
const declaration = { method: "MOBILE_MONEY", amount: 5_000, months: 1, paidOn: "2026-10-15" };

let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  await setPlatformProfile({ notifyEmail: "operator@example.test" });
  useEmailTransportForTests(mailbox.transport());
  await giveBillingAddress(LEGACY_FLEET_ID);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEmailTransportForTests();
});

describe("subscriptionView", () => {
  it("prices the plan the fleet's size calls for, in its franc", async () => {
    const manager = await createManager();
    for (const number of [1, 2, 3, 4]) await createMotorcycle({ number });
    const view = await subscriptionView(manager, NOW);
    expect(view.motorcyclesInService).toBe(4);
    expect(view.plan.plan).toBe("PRO");
    expect(view.currency.code).toBe("XAF");
    expect(view.prices).toEqual([
      { months: 1, amount: 12_500 },
      { months: 3, amount: 37_500 },
      { months: 6, amount: 75_000 },
      { months: 12, amount: 125_000 },
    ]);
    expect(view.reference).toMatch(/^MT-/);
  });

  it("lists the fleet's payments, newest first, for a partner too", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    await declarePayment(manager, declaration, NOW);
    await declarePayment(manager, { ...declaration, months: 3, amount: 15_000 }, NOW);
    const view = await subscriptionView(partner, NOW);
    expect(view.payments.map((payment) => payment.months)).toEqual([3, 1]);
    expect(view.payments.every((payment) => payment.status === "DECLARED")).toBe(true);
    expect(view.lastRenewal).toBeNull();
  });

  it("offers the last confirmed payment as a one-tap renewal", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    await declarePayment(manager, { ...declaration, months: 3, amount: 15_000 }, NOW);
    expect((await subscriptionView(manager, NOW)).lastRenewal).toBeNull();
    await recordPayment(
      operator.id,
      manager.fleetId,
      {
        amount: 15_000,
        months: 3,
        plan: "ESSENTIAL",
        method: "MOBILE_MONEY",
        paidOn: "2026-10-15",
      },
      NOW,
    );
    const view = await subscriptionView(manager, NOW);
    expect(view.lastRenewal).toEqual({
      months: 3,
      method: "MOBILE_MONEY",
      amount: 15_000,
    });
  });
});

describe("declarePayment", () => {
  it("records the declaration and tells the operator", async () => {
    const manager = await createManager();
    const { id } = await declarePayment(
      manager,
      { ...declaration, payerReference: " TX-42 " },
      NOW,
    );
    const view = await subscriptionView(manager, NOW);
    expect(view.payments[0]).toMatchObject({
      id,
      status: "DECLARED",
      payerReference: "TX-42",
      plan: "ESSENTIAL",
    });
    const told = mailbox.to("operator@example.test");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toContain("TX-42");
  });

  it("stays open once writing has closed: that is when it matters", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    await suspendFleet(operator.id, manager.fleetId);
    await expect(declarePayment(manager, declaration, NOW)).resolves.toMatchObject({
      id: expect.any(String),
    });
  });

  it("keeps writing open while a declaration waits, except under a suspension", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    // A lapsed trial: status stays TRIAL, the end is in the past.
    await asOwner(
      `UPDATE fleets SET status = 'TRIAL',
              "trialEndsAt" = ${literal("2026-10-01T00:00:00.000Z")}::timestamptz,
              "paidThroughOn" = NULL
       WHERE id = ${literal(manager.fleetId)}`,
    );
    expect(await fleetMayWrite(manager.fleetId, NOW)).toBe(false);
    expect((await subscriptionView(manager, NOW)).pendingDeclaration).toBe(false);

    await declarePayment(manager, declaration, NOW);
    expect(await fleetMayWrite(manager.fleetId, NOW)).toBe(true);
    expect((await subscriptionView(manager, NOW)).pendingDeclaration).toBe(true);

    const view = await subscriptionView(manager, NOW);
    await withdrawDeclaredPayment(manager, view.payments[0]!.id, NOW);
    expect(await fleetMayWrite(manager.fleetId, NOW)).toBe(false);

    await suspendFleet(operator.id, manager.fleetId);
    await declarePayment(manager, declaration, NOW);
    expect(await fleetMayWrite(manager.fleetId, NOW)).toBe(false);
    expect((await subscriptionView(manager, NOW)).pendingDeclaration).toBe(false);
  });

  it("lets a manager withdraw a declaration the operator has not looked at", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    const { id } = await declarePayment(manager, declaration, NOW);
    await expect(withdrawDeclaredPayment(partner, id, NOW)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await withdrawDeclaredPayment(manager, id, NOW);
    const view = await subscriptionView(manager, NOW);
    expect(view.payments[0]).toMatchObject({
      id,
      status: "REJECTED",
      note: "system:paymentWithdrawn",
    });
    await expect(withdrawDeclaredPayment(manager, id, NOW)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("is a manager's, with a known method, a positive amount, a sane length and no future date", async () => {
    const manager = await createManager();
    const partner = await createPartner();
    await expect(declarePayment(partner, declaration, NOW)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    await expect(
      declarePayment(manager, { ...declaration, method: "CHEQUE" }, NOW),
    ).rejects.toMatchObject({
      messageKey: "errors.INVALID_INPUT",
    });
    await expect(
      declarePayment(manager, { ...declaration, amount: -1 }, NOW),
    ).rejects.toMatchObject({
      messageKey: "validation.amountPositive",
    });
    await expect(declarePayment(manager, { ...declaration, months: 0 }, NOW)).rejects.toMatchObject(
      {
        messageKey: "billing.monthsRange",
      },
    );
    await expect(
      declarePayment(manager, { ...declaration, paidOn: "2026-10-17" }, NOW),
    ).rejects.toMatchObject({
      messageKey: "billing.paidOnInFuture",
    });
  });

  it("refuses until the fleet has a billing address for the invoice", async () => {
    const manager = await createManager();
    await asOwner(
      `UPDATE fleets SET "billingAddress" = NULL WHERE id = ${literal(manager.fleetId)}`,
    );
    await expect(declarePayment(manager, declaration, NOW)).rejects.toMatchObject({
      messageKey: "billing.needBillingAddress",
    });
    expect((await subscriptionView(manager, NOW)).billingAddress).toBeNull();
  });
});

describe("paymentReceipt", () => {
  it("opens a confirmed payment's receipt for the fleet, and nothing else", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    const declared = await declarePayment(manager, declaration, NOW);
    await expect(paymentReceipt(manager, declared.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { id } = await recordPayment(
      operator.id,
      manager.fleetId,
      { amount: 5_000, months: 1, plan: "ESSENTIAL", method: "CASH", paidOn: "2026-10-16" },
      NOW,
    );
    const receipt = await paymentReceipt(manager, id);
    expect(receipt).toMatchObject({
      status: "CONFIRMED",
      amount: 5_000,
      fleetReference: expect.stringMatching(/^MT-/),
    });
    expect(receipt.receiptNumber).toMatch(/^FAC-2026-\d{4}$/);
  });
});
