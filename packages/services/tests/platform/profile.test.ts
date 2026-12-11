import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_PLATFORM_PROFILE, type PlatformProfile } from "@mtm/domain";
import { platformProfile, updatePlatformProfile } from "../../src";
import { createManager, createPlatformOperator, db, resetDatabase } from "../support/helpers";

/**
 * The platform's own coordinates: how fleets pay it, how they reach it, who
 * sells. One row an operator writes from the console and every fleet reads;
 * nobody else writes it, and every change lands on the platform's trail.
 */

beforeEach(resetDatabase);

const WRITTEN: PlatformProfile = {
  ...EMPTY_PLATFORM_PROFILE,
  paymentMobileMoney: "Wave · +000 00 00 00 · Platform",
  paymentIban: "XX00 0000 0000",
  paymentAccountName: "Platform",
  supportEmail: "help@example.test",
  supportWhatsapp: "+000 11 22 33",
  notifyEmail: "ops@example.test",
  legalName: "Platform SARL",
  legalAddress: "1 Road\nCity",
  legalEmail: "legal@example.test",
  vatRegime: "standard",
  vatRatePercent: 18,
};

describe("platformProfile", () => {
  it("is empty on a new platform", async () => {
    expect(await platformProfile()).toEqual(EMPTY_PLATFORM_PROFILE);
  });
});

describe("updatePlatformProfile", () => {
  it("writes the coordinates an operator typed, and every page reads them at once", async () => {
    const operator = await createPlatformOperator();
    await updatePlatformProfile(operator.id, WRITTEN);
    expect(await platformProfile()).toEqual(WRITTEN);
  });

  it("files the change on the platform's trail, with the row before and after", async () => {
    const operator = await createPlatformOperator();
    await updatePlatformProfile(operator.id, WRITTEN);
    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "PlatformSettings", action: "UPDATE" },
    });
    expect(event).toMatchObject({
      fleetId: null,
      actorId: operator.id,
      entityId: "current",
      reason: "system:platformProfileChanged",
    });
    expect(event.before).toMatchObject({ paymentMobileMoney: null });
    expect(event.after).toMatchObject({ paymentMobileMoney: WRITTEN.paymentMobileMoney });
  });

  it("refuses a manager, and changes nothing", async () => {
    const manager = await createManager();
    await expect(updatePlatformProfile(manager.id, WRITTEN)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
    expect(await platformProfile()).toEqual(EMPTY_PLATFORM_PROFILE);
  });
});
