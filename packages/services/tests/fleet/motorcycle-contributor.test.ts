import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { capitalReport } from "../../src/reporting/capital";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createManager,
  createManagingPartner,
  createPartner,
  db,
  resetDatabase,
} from "../support/helpers";

/**
 * A motorcycle a partner brought — bought with their own money, or owned
 * before the books — is their contribution in kind: the writer names only an
 * active capital partner, and the capital counts its price.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManagingPartner();
});

const motorcycle = (number: number, contributedById: string | null) => ({
  number,
  make: "Test",
  status: "ACTIVE" as const,
  acquiredOn: toBusinessDay("2026-01-02"),
  enteredServiceOn: toBusinessDay("2026-01-05"),
  purchasePrice: 450_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  contributedById,
});

describe("a motorcycle brought in", () => {
  it("is the named partner's contribution in kind, in the capital", async () => {
    await upsertMotorcycle(motorcycle(1, manager.id), manager, TODAY);
    await upsertMotorcycle(motorcycle(2, null), manager, TODAY);

    const capital = await capitalReport(TODAY);
    expect(capital.contributedCapital).toBe(450_000);
    // Both are in the fleet's value; only the one brought in is capital.
    expect(capital.fleetValue).toBe(900_000);
  });

  it("names only an active capital partner of the fleet", async () => {
    const employee = await createManager("employee@test.local");
    await expect(
      upsertMotorcycle(motorcycle(1, employee.id), manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "contribution.notAPartner" });
    await expect(
      upsertMotorcycle(motorcycle(1, "00000000-0000-7000-8000-00000000dead"), manager, TODAY),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await db.motorcycle.count()).toBe(0);
  });

  it("keeps a partner named before, once they have left", async () => {
    const partner = await createPartner();
    const { id } = await upsertMotorcycle(motorcycle(1, partner.id), manager, TODAY);
    await db.membership.updateMany({ where: { userId: partner.id }, data: { isActive: false } });

    await upsertMotorcycle(
      { ...motorcycle(1, partner.id), id, make: "Other", reason: "make typed wrong" },
      manager,
      TODAY,
    );
    expect((await db.motorcycle.findUniqueOrThrow({ where: { id } })).contributedById).toBe(
      partner.id,
    );
  });
});
