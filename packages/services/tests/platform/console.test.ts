import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet } from "@mtm/database";
import { declarePayment } from "../../src/billing/subscription";
import { signupFleet } from "../../src/identity/signup";
import { suspendFleet } from "../../src/platform/access";
import { recordPayment } from "../../src/platform/payments";
import {
  platformFleet,
  platformFleets,
  platformOverview,
  platformPayments,
  platformPaymentsCsv,
  platformReceipt,
} from "../../src/platform/console";
import { isPlatformOperator } from "../../src/platform/operators";
import {
  createManager,
  createPlatformOperator,
  db,
  giveBillingAddress,
  resetDatabase,
} from "../support/helpers";

/** What the operator's console reads across fleets, and that nobody else may. */

beforeEach(resetDatabase);

const NOW = new Date("2026-10-16T10:00:00.000Z");

async function fleet(username: string, openedAt = new Date("2026-10-10T10:00:00.000Z")) {
  const opened = await signupFleet(
    {
      name: `Owner ${username}`,
      fleetName: `Fleet ${username}`,
      username,
      email: `${username}@example.test`,
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
      contactPhone: "+000 1",
    },
    openedAt,
  );
  await giveBillingAddress(opened.fleetId);
  return {
    ...opened,
    actor: { id: opened.userId, fleetId: opened.fleetId, role: "MANAGER" as const },
  };
}

describe("who runs the platform", () => {
  it("is an account the owner named, while it is active", async () => {
    const operator = await createPlatformOperator();
    const manager = await createManager();
    expect(await isPlatformOperator(operator.id)).toBe(true);
    expect(await isPlatformOperator(manager.id)).toBe(false);
  });

  it("keeps every cross-fleet read from anyone else", async () => {
    const manager = await createManager();
    await expect(platformFleets(manager.id)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    await expect(platformPayments(manager.id)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
  });
});

describe("platformFleets", () => {
  it("lists every fleet with its managers, size, standing and declared payments", async () => {
    const a = await fleet("console-a");
    const b = await fleet("console-b");
    const operator = await createPlatformOperator();
    await declarePayment(
      a.actor,
      { method: "CASH", amount: 5_000, months: 1, paidOn: "2026-10-15" },
      NOW,
    );
    await suspendFleet(operator.id, b.fleetId);

    const fleets = await platformFleets(operator.id, NOW);
    const first = fleets.find((row) => row.id === a.fleetId)!;
    expect(first).toMatchObject({
      name: "Fleet console-a",
      status: "TRIAL",
      contactPhone: "+000 1",
      motorcyclesInService: 0,
      declaredPayments: 1,
      mayWrite: true,
      daysLeft: 24,
    });
    expect(first.managers).toEqual([
      { name: "Owner console-a", username: "console-a", email: "console-a@example.test" },
    ]);
    expect(first.plan.plan).toBe("ESSENTIAL");
    expect(fleets.find((row) => row.id === b.fleetId)).toMatchObject({
      status: "SUSPENDED",
      mayWrite: false,
    });
  });
});

describe("platformOverview", () => {
  it("counts trials, paying and closed fleets, what is declared and what came in this month", async () => {
    const trial = await fleet("overview-trial");
    const paying = await fleet("overview-paying");
    const operator = await createPlatformOperator();
    await recordPayment(
      operator.id,
      paying.fleetId,
      { amount: 5_000, months: 1, plan: "ESSENTIAL", method: "CASH", paidOn: "2026-10-16" },
      NOW,
    );
    await declarePayment(
      trial.actor,
      { method: "MOBILE_MONEY", amount: 5_000, months: 1, paidOn: "2026-10-16" },
      NOW,
    );

    const overview = await platformOverview(operator.id, NOW);
    expect(overview.onTrial).toBeGreaterThanOrEqual(1);
    expect(overview.paying).toBeGreaterThanOrEqual(1);
    expect(overview.declared.map((payment) => payment.fleetId)).toContain(trial.fleetId);
    expect(overview.collectedThisMonth).toEqual(
      expect.arrayContaining([{ currencyCode: "XOF", amount: expect.any(Number) }]),
    );
    expect(overview.recentSignups.map((row) => row.id)).toEqual(
      expect.arrayContaining([trial.fleetId, paying.fleetId]),
    );
  });
});

describe("platformFleet", () => {
  it("reads one fleet in full: its members, its books and its payments", async () => {
    const { fleetId } = await fleet("detail");
    const operator = await createPlatformOperator();
    const { id } = await recordPayment(
      operator.id,
      fleetId,
      { amount: 5_000, months: 1, plan: "ESSENTIAL", method: "CASH", paidOn: "2026-10-16" },
      NOW,
    );
    const detail = await platformFleet(operator.id, fleetId, NOW);
    expect(detail).toMatchObject({ currencyCode: "XOF", timeZone: "UTC", drivers: 0 });
    expect(detail.termsAcceptedAt).not.toBeNull();
    expect(detail.members).toEqual([
      {
        userId: expect.any(String),
        name: "Owner detail",
        username: "detail",
        email: "detail@example.test",
        role: "MANAGER_PARTNER",
        isActive: true,
        hasPasskey: false,
        hasTotp: false,
      },
    ]);
    expect(detail.payments.map((payment) => payment.id)).toEqual([id]);
    const receipt = await platformReceipt(operator.id, fleetId, id);
    expect(receipt.receiptNumber).toMatch(/^FAC-2026-\d{4}$/);
    await expect(
      platformFleet(operator.id, "00000000-0000-7000-8000-000000000099", NOW),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      platformReceipt(operator.id, "00000000-0000-7000-8000-000000000099", id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    // The operator read the fleet without becoming one of its members.
    enterFleet(fleetId);
    expect(await db.membership.count({ where: { fleetId, userId: operator.id } })).toBe(0);
  });
});

describe("platformPaymentsCsv", () => {
  it("writes every payment for the operator's books, oldest first, and nobody else's", async () => {
    // Before any signup: a signup leaves its own fleet entered for the rest of the test.
    const manager = await createManager();
    const a = await fleet("csv-a");
    const operator = await createPlatformOperator();
    await declarePayment(
      a.actor,
      {
        method: "CASH",
        amount: 5_000,
        months: 1,
        paidOn: "2026-10-15",
        payerReference: "=SUM(A1)",
      },
      NOW,
    );
    await recordPayment(
      operator.id,
      a.fleetId,
      {
        amount: 15_000,
        months: 3,
        plan: "ESSENTIAL",
        method: "MOBILE_MONEY",
        paidOn: "2026-10-16",
      },
      NOW,
    );
    const csv = await platformPaymentsCsv(operator.id);
    const lines = csv
      .replace(/^\uFEFF/, "")
      .trimEnd()
      .split("\r\n");
    expect(lines[0]).toBe(
      "receipt_number,credit_note_number,fleet_reference,fleet_name,status,method,plan,months,amount,currency,paid_on,covers_from,covers_through,payer_reference,decided_at,declared_at,note",
    );
    const mine = lines.filter((line) => line.includes("Fleet csv-a"));
    expect(mine).toHaveLength(2);
    expect(mine[0]).toContain(",DECLARED,CASH,");
    // A formula typed by a payer is written as text, never run by the spreadsheet.
    expect(mine[0]).toContain(",'=SUM(A1),");
    expect(mine[1]).toMatch(
      /^FAC-2026-\d{4},,MT-[0-9A-Z]{6},Fleet csv-a,CONFIRMED,MOBILE_MONEY,ESSENTIAL,3,15000,XOF,2026-10-16,/,
    );
    await expect(platformPaymentsCsv(manager.id)).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
  });
});
