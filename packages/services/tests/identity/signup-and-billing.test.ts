import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterFleet, LEGACY_FLEET_ID } from "@mtm/database";
import { FLEET_REFERENCE_PATTERN, FleetStatus } from "@mtm/domain";
import { createAccount } from "../../src/identity/accounts/lifecycle";
import { signInWithPassword } from "../../src/identity/sign-in";
import { fleetBillingView, fleetMayWrite } from "../../src/billing/fleet-access";
import { listAccountFleets, openSession, switchSessionFleet } from "../../src/identity/sessions";
import {
  fleetProfile,
  openAnotherFleet,
  signupFleet,
  updateFleetProfile,
} from "../../src/identity/signup";
import { suspendFleet } from "../../src/platform/access";
import { recordPayment } from "../../src/platform/payments";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import {
  createManager,
  createPartner,
  createPlatformOperator,
  db,
  giveBillingAddress,
  resetDatabase,
  setPlatformProfile,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * Opening a fleet — from the public site or beside one already run — and what
 * decides whether it may write: a trial, a payment the operator recorded, a
 * suspension.
 */

const PASSWORD = "correct-horse-battery-staple";

function input(overrides: Partial<Parameters<typeof signupFleet>[0]> = {}) {
  return {
    name: "Ada Lovelace",
    fleetName: "Ada's cabs",
    username: "ada",
    email: "ada@example.test",
    password: PASSWORD,
    timeZone: "UTC",
    currencyCode: "XOF",
    ...overrides,
  };
}

let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  await setPlatformProfile({ notifyEmail: "operator@example.test" });
  useEmailTransportForTests(mailbox.transport());
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEmailTransportForTests();
});

describe("signupFleet", () => {
  it("opens a trial fleet with a reference, its terms, and a manager who chose their password", async () => {
    const opened = await signupFleet(input({ locale: "fr", contactPhone: " +000 00 00 " }));
    expect(opened.fleetId).not.toBe(LEGACY_FLEET_ID);
    enterFleet(opened.fleetId);

    const fleet = await db.fleet.findUniqueOrThrow({ where: { id: opened.fleetId } });
    expect(fleet).toMatchObject({
      name: "Ada's cabs",
      status: FleetStatus.TRIAL,
      contactPhone: "+000 00 00",
    });
    expect(fleet.reference).toMatch(FLEET_REFERENCE_PATTERN);
    expect(fleet.trialEndsAt).not.toBeNull();
    expect(fleet.termsAcceptedAt).not.toBeNull();

    const user = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(user).toMatchObject({
      name: "Ada Lovelace",
      username: "ada",
      email: "ada@example.test",
      mustChangePassword: false,
      locale: "fr",
    });
    const membership = await db.membership.findFirstOrThrow({
      where: { fleetId: opened.fleetId, userId: opened.userId },
    });
    expect(membership.role).toBe("MANAGER_PARTNER");
    await expect(
      db.operation.findUniqueOrThrow({ where: { fleetId: opened.fleetId } }),
    ).resolves.toMatchObject({ fleetId: opened.fleetId });
    await expect(
      db.fleetSettings.findUniqueOrThrow({ where: { fleetId: opened.fleetId } }),
    ).resolves.toMatchObject({ fleetId: opened.fleetId });
    const created = await db.auditEvent.findFirst({
      where: { entityType: "Fleet", entityId: opened.fleetId, action: "CREATE" },
    });
    expect(created).not.toBeNull();
  });

  it("welcomes the manager and tells the operator a fleet arrived", async () => {
    await signupFleet(input({ locale: "en" }));
    const welcome = mailbox.to("ada@example.test");
    expect(welcome).toHaveLength(2);
    expect(welcome[0]!.subject).toContain("Ada's cabs");
    expect(welcome[1]!.text).toContain("/verify-email/");
    const told = mailbox.to("operator@example.test");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toMatch(/MT-[0-9A-Z]{6}/);
    expect(told[0]!.text).toContain("ada@example.test");
  });

  it("opens an account with no handle, which signs in with its address", async () => {
    const opened = await signupFleet(input({ username: null }));
    const user = await db.user.findUniqueOrThrow({ where: { id: opened.userId } });
    expect(user.username).toBeNull();
    expect(await signInWithPassword("Ada@Example.test", PASSWORD)).toMatchObject({ ok: true });
  });

  it("asks for an address, a fleet name and a currency it knows", async () => {
    await expect(signupFleet(input({ email: "  " }))).rejects.toMatchObject({
      messageKey: "validation.emailRequired",
    });
    await expect(signupFleet(input({ fleetName: "   " }))).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    await expect(signupFleet(input({ currencyCode: "ZZZ" }))).rejects.toMatchObject({
      messageKey: "validation.currencyCodeFormat",
    });
  });

  it("refuses a username or an address already taken", async () => {
    await signupFleet(input());
    await expect(
      signupFleet(input({ email: "other@example.test", fleetName: "Second" })),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "settings.usernameTaken" });
    await expect(
      signupFleet(input({ username: "other", fleetName: "Third" })),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "settings.emailTaken" });
  });

  it("turns away a burst of fleets from one address", async () => {
    for (let index = 0; index < 20; index += 1) {
      await signupFleet(
        input({
          username: `burst-${index}`,
          email: `burst-${index}@example.test`,
          clientAddress: "203.0.113.9",
        }),
      );
    }
    await expect(
      signupFleet(
        input({ username: "burst-x", email: "burst-x@example.test", clientAddress: "203.0.113.9" }),
      ),
    ).rejects.toMatchObject({ messageKey: "marketing.signupThrottled" });
  });
});

describe("another fleet", () => {
  it("opens a second business with its own trial, managed by the same person", async () => {
    const first = await signupFleet(input());
    enterFleet(first.fleetId);
    const actor = { id: first.userId, fleetId: first.fleetId, role: "MANAGER_PARTNER" as const };
    const second = await openAnotherFleet(actor, {
      fleetName: "Second cabs",
      timeZone: "Africa/Lagos",
      currencyCode: "XAF",
    });
    expect(second.fleetId).not.toBe(first.fleetId);
    const fleets = await listAccountFleets(first.userId);
    expect(fleets.map((row) => row.name).sort()).toEqual(["Ada's cabs", "Second cabs"]);
    enterFleet(second.fleetId);
    const fleet = await db.fleet.findUniqueOrThrow({ where: { id: second.fleetId } });
    expect(fleet.status).toBe(FleetStatus.TRIAL);
    await expect(
      db.operation.findUniqueOrThrow({ where: { fleetId: second.fleetId } }),
    ).resolves.toMatchObject({ currencyCode: "XAF", timeZone: "Africa/Lagos" });
  });

  it("is a manager's to open", async () => {
    const partner = await createPartner();
    await expect(
      openAnotherFleet(partner, { fleetName: "Mine", timeZone: "UTC", currencyCode: "XOF" }),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
  });
});

describe("the fleet's profile", () => {
  it("renames the fleet and its contact, on the trail, and keeps its reference", async () => {
    const manager = await createManager();
    const before = await fleetProfile(manager);
    await updateFleetProfile(manager, { name: "Renamed cabs", contactPhone: "+000 11" });
    const after = await fleetProfile(manager);
    expect(after).toEqual({
      name: "Renamed cabs",
      contactPhone: "+000 11",
      billingAddress: null,
      reference: before.reference,
    });
    const event = await db.auditEvent.findFirst({
      where: { entityType: "Fleet", entityId: manager.fleetId, action: "UPDATE" },
    });
    expect(event?.reason).toBe("system:fleetProfileChanged");
    // Saving the same thing again writes nothing.
    await updateFleetProfile(manager, { name: "Renamed cabs", contactPhone: "+000 11" });
    expect(
      await db.auditEvent.count({
        where: { entityType: "Fleet", entityId: manager.fleetId, action: "UPDATE" },
      }),
    ).toBe(1);
  });

  it("refuses a blank name and a partner", async () => {
    const manager = await createManager();
    await expect(updateFleetProfile(manager, { name: "  " })).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    const partner = await createPartner();
    await expect(updateFleetProfile(partner, { name: "Mine" })).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

describe("fleet billing", () => {
  it("lets a trial write, then a paid period, and not a suspended fleet", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    expect(await fleetMayWrite(manager.fleetId)).toBe(true);
    const before = await fleetBillingView(manager.fleetId);
    expect(before).toMatchObject({ mayWrite: true, pendingDeclaration: false });
    expect(before?.reference).toMatch(FLEET_REFERENCE_PATTERN);

    await giveBillingAddress(manager.fleetId);
    await recordPayment(operator.id, manager.fleetId, {
      amount: 5_000,
      months: 1,
      plan: "ESSENTIAL",
      method: "MOBILE_MONEY",
      paidOn: new Date().toISOString().slice(0, 10),
    });
    const active = await db.fleet.findUniqueOrThrow({ where: { id: manager.fleetId } });
    expect(active.status).toBe(FleetStatus.ACTIVE);
    expect(active.paidThroughOn).not.toBeNull();
    expect(await fleetMayWrite(manager.fleetId)).toBe(true);

    await suspendFleet(operator.id, manager.fleetId);
    expect(await fleetMayWrite(manager.fleetId)).toBe(false);
    expect(await fleetMayWrite("00000000-0000-7000-8000-000000000099")).toBe(false);
    expect(await fleetBillingView(manager.fleetId)).toMatchObject({
      status: FleetStatus.SUSPENDED,
      mayWrite: false,
    });
    expect(await fleetBillingView("00000000-0000-7000-8000-000000000099")).toBeNull();
  });

  it("stops a manager writing once the fleet is suspended", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    await suspendFleet(operator.id, manager.fleetId);
    await expect(
      updateFleetSettings({ taskSoonDays: 3, reason: "sooner" }, manager),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED", messageKey: "billing.writeBlocked" });
  });

  it("refuses opening an account once the fleet is suspended", async () => {
    const manager = await createManager();
    const operator = await createPlatformOperator();
    await suspendFleet(operator.id, manager.fleetId);
    await expect(
      createAccount(
        {
          name: "Partner",
          username: "suspended-partner",
          email: null,
          password: PASSWORD,
          role: "PARTNER",
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED", messageKey: "billing.writeBlocked" });
  });
});

describe("switching fleets", () => {
  it("lists memberships and points the session at another fleet", async () => {
    const first = await signupFleet(
      input({ fleetName: "First cabs", username: "ada-switch", email: "a1@example.test" }),
    );
    const second = await signupFleet(
      input({
        name: "Other",
        fleetName: "Second cabs",
        username: "other-switch",
        email: "a2@example.test",
      }),
    );
    // Give Ada a seat on the second fleet so she can switch.
    enterFleet(second.fleetId);
    await db.membership.create({
      data: {
        fleetId: second.fleetId,
        userId: first.userId,
        role: "MANAGER",
      },
    });

    const fleets = await listAccountFleets(first.userId);
    expect(fleets.map((row) => row.name).sort()).toEqual(["First cabs", "Second cabs"]);

    const { token } = await openSession(first.userId, { fleetId: first.fleetId });
    const opened = await switchSessionFleet(token, second.fleetId);
    expect(opened).toMatchObject({ fleetId: second.fleetId, name: "Second cabs" });
    const session = await db.session.findFirstOrThrow({
      where: { userId: first.userId },
      orderBy: { createdAt: "desc" },
    });
    expect(session.fleetId).toBe(second.fleetId);
  });
});
