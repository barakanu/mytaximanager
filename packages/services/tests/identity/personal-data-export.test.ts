import { beforeEach, describe, expect, it } from "vitest";
import { enterFleet } from "@mtm/database";
import { businessDayToDate, toBusinessDay as day } from "@mtm/domain";
import { saveDriverPaper } from "../../src/fleet/driver-papers";
import { exportPersonalData } from "../../src/identity/personal-data-export";
import { signupFleet } from "../../src/identity/signup";
import type { Actor } from "../../src/shared/actor";
import { openSession } from "../../src/identity/sessions";
import {
  createDriver,
  createMotorcycle,
  createUser,
  db,
  resetDatabase,
  writtenContribution,
  writtenPayout,
} from "../support/helpers";
import { TODAY } from "../support/clock";

/**
 * One person's data, as a portable copy.
 *
 * Distinct from the fleet exports: what is checked here is that the package
 * names its subject and carries their identifiers.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createUser({ role: "MANAGER" });
});

describe("exportPersonalData", () => {
  it("packages a driver's identifiers", async () => {
    const driver = await createDriver("Portable");
    await db.driver.update({
      where: { id: driver.id },
      data: { phone: "+15555550111" },
    });

    const { fileName, content } = await exportPersonalData("driver", driver.id, manager);
    expect(fileName).toContain(driver.id);
    const parsed = JSON.parse(content) as {
      subject: string;
      driver: { name: string; phone: string | null };
    };
    expect(parsed.subject).toBe("driver");
    expect(parsed.driver.name).toBe("Portable");
    expect(parsed.driver.phone).toBe("+15555550111");
  });

  it("carries every connection, however many there are", async () => {
    await db.connectionEvent.createMany({
      data: Array.from({ length: 130 }, () => ({ userId: manager.id, kind: "SIGN_IN" })),
    });

    const { content } = await exportPersonalData("user", manager.id, manager);
    const parsed = JSON.parse(content) as { connections: unknown[] };
    expect(parsed.connections).toHaveLength(130);
  });

  it("packages a user's account surface", async () => {
    const { fileName, content } = await exportPersonalData("user", manager.id, manager);
    const parsed = JSON.parse(content) as {
      subject: string;
      account: { id: string };
    };
    expect(fileName).toContain(manager.id);
    expect(parsed.subject).toBe("user");
    expect(parsed.account.id).toBe(manager.id);
  });

  it("carries everything held about a partner: sessions, devices, connections and money", async () => {
    const partner = await createUser({ role: "PARTNER", username: "meitner", locale: "en" });
    await openSession(partner.id, {
      userAgent: "Phone",
      connection: { kind: "SIGN_IN", ipAddress: "203.0.113.5" },
    });
    await db.trustedDevice.create({
      data: { tokenHash: "device", userId: partner.id, label: "Phone" },
    });
    await db.pushSubscription.create({
      data: { userId: partner.id, endpoint: "https://push.example.com/p", p256dh: "k", auth: "a" },
    });
    await writtenContribution({ partnerId: partner.id, date: "2026-09-07", amount: 100_000 });
    await writtenPayout({ partnerId: partner.id, date: "2026-09-08", amount: 50_000 });

    // Their own, asked for by themselves: no manager needed.
    const { content } = await exportPersonalData("user", partner.id, partner);
    const parsed = JSON.parse(content) as Record<string, unknown[]> & {
      account: Record<string, unknown>;
    };
    expect(parsed.account).toMatchObject({
      username: "meitner",
      locale: "en",
      memberships: [{ fleetId: partner.fleetId, role: "PARTNER" }],
    });
    expect(parsed.sessions).toMatchObject([{ userAgent: "Phone" }]);
    expect(parsed.connections).toMatchObject([{ kind: "SIGN_IN", ipAddress: "203.0.113.5" }]);
    expect(parsed.trustedDevices).toMatchObject([{ label: "Phone" }]);
    expect(parsed.pushSubscriptions).toMatchObject([{ endpoint: "https://push.example.com/p" }]);
    expect(parsed.contributions).toMatchObject([
      { date: "2026-09-07", amount: 100_000, voided: false },
    ]);
    expect(parsed.payouts).toMatchObject([{ date: "2026-09-08", amount: 50_000, voided: false }]);
  });

  it("carries a driver's assignments and documents", async () => {
    const driver = await createDriver("Assigned");
    const motorcycle = await createMotorcycle({ number: 7 });
    await db.assignment.create({
      data: { driverId: driver.id, motorcycleId: motorcycle.id, startsOn: new Date("2026-02-01") },
    });

    const { content } = await exportPersonalData("driver", driver.id, manager);
    expect(JSON.parse(content)).toMatchObject({
      assignments: [{ motorcycleNumber: 7, startsOn: "2026-02-01", endsOn: null }],
      attachments: [],
    });
  });

  it("carries a driver's papers, the dated one and the one with no term", async () => {
    const driver = await createDriver("Papered");
    await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "LICENCE",
        issuedOn: day("2026-02-01"),
        expiresOn: day("2027-02-01"),
        reference: "PERM-7",
        notes: "filed",
      },
      manager,
      TODAY,
    );
    await saveDriverPaper({ driverId: driver.id, kind: "MEDICAL" }, manager, TODAY);

    const { content } = await exportPersonalData("driver", driver.id, manager);
    const { papers } = JSON.parse(content) as { papers: readonly { kind: string }[] };
    expect([...papers].sort((a, b) => a.kind.localeCompare(b.kind))).toMatchObject([
      {
        kind: "LICENCE",
        issuedOn: "2026-02-01",
        expiresOn: "2027-02-01",
        reference: "PERM-7",
        notes: "filed",
      },
      { kind: "MEDICAL", issuedOn: null, expiresOn: null, reference: null, notes: null },
    ]);
  });

  it("refuses a subject that does not exist", async () => {
    const nobody = crypto.randomUUID();
    await expect(exportPersonalData("user", nobody, manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "settings.account" },
    });
    await expect(exportPersonalData("driver", nobody, manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "driver.one" },
    });
  });

  it("refuses another fleet's account id, the same way a missing one does", async () => {
    const elsewhere = await signupFleet({
      name: "Elsewhere",
      fleetName: "Other cabs",
      username: "elsewhere-export",
      email: "elsewhere-export@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterFleet(manager.fleetId);
    await expect(exportPersonalData("user", elsewhere.userId, manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "settings.account" },
    });
  });

  it("refuses another fleet's driver id under row-level security", async () => {
    const elsewhere = await signupFleet({
      name: "Elsewhere",
      fleetName: "Driver cabs",
      username: "elsewhere-driver",
      email: "elsewhere-driver@example.test",
      password: "correct-horse-battery-staple",
      timeZone: "UTC",
      currencyCode: "XOF",
    });
    enterFleet(elsewhere.fleetId);
    const foreign = await db.driver.create({
      data: {
        fleetId: elsewhere.fleetId,
        name: "Foreign",
        joinedOn: businessDayToDate(TODAY),
      },
    });
    enterFleet(manager.fleetId);
    await expect(exportPersonalData("driver", foreign.id, manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what: "driver.one" },
    });
  });
});
