import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { upsertOperatingTerms } from "@mtm/database/owner";
import { OPERATION, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import type { Actor } from "../../src/shared/actor";
import {
  OPERATING_TERMS_CACHE_TTL_MS,
  structureIsFixed,
  currentBusinessDay,
  operatingTerms,
  operatingTermsForDisplay,
  resetOperatingTermsCache,
  setOperatingTermsClockForTests,
  updateOperatingDefaults,
  updateOperatingStructure,
} from "../../src/shared/terms";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  ownerConnectionString,
  resetDatabase,
  restoreSeededTerms,
  trailOf,
} from "../support/helpers";

/**
 * The deployment's operating terms: the row is the source, Settings edits the
 * zone, the currency — until the books hold an amount — the peg and the two
 * defaults, and the migrate step seeds a database once and never rewrites it.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  resetOperatingTermsCache();
  manager = await createManager();
});

// The operations row is not truncated between tests — it is the deployment's
// own terms, not fixture data — so what each test changed is put back.
afterEach(restoreSeededTerms);
afterAll(restoreSeededTerms);

const PEGGED = {
  timeZone: OPERATION.timeZone,
  currency: OPERATION.currency,
  fixedRate: { foreignCode: "EUR", foreignMinorUnitExponent: 2, scaledRate: 655_957_000 },
  reason: "the terms as agreed",
} as const;

describe("updateOperatingDefaults", () => {
  it("changes what a new motorcycle inherits", async () => {
    const terms = await updateOperatingDefaults(
      { defaultDailyTarget: 7000, defaultMaintenanceShare: 1200, reason: "adjusted defaults" },
      manager,
    );

    expect(terms.defaultDailyTarget).toBe(7000);
    const row = await db.operation.findFirstOrThrow();
    expect(row.defaultDailyTarget).toBe(7000);
    expect(row.defaultMaintenanceShare).toBe(1200);
  });

  it("refuses a maintenance share that would swallow the whole day", async () => {
    await expect(
      updateOperatingDefaults(
        {
          defaultDailyTarget: OPERATION.defaultDailyTarget,
          defaultMaintenanceShare: OPERATION.defaultDailyTarget,
          reason: "adjusted defaults",
        },
        manager,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "validation.maintenanceShareTooHigh",
    });
  });

  it("refuses each figure with its own reason, not one sentence for every refusal", async () => {
    await expect(
      updateOperatingDefaults(
        {
          defaultDailyTarget: 0,
          defaultMaintenanceShare: 0,
          reason: "adjusted defaults",
        },
        manager,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT", messageKey: "validation.amountPositive" });
  });

  it("is written with the row on the trail", async () => {
    const was = await db.operation.findFirstOrThrow();
    await updateOperatingDefaults(
      { defaultDailyTarget: 7100, defaultMaintenanceShare: 1300, reason: "adjusted defaults" },
      manager,
    );
    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Operation", action: "UPDATE" },
    });
    expect(event.before).toMatchObject({
      defaultDailyTarget: was.defaultDailyTarget,
      timeZone: was.timeZone,
    });
    expect(event.after).toMatchObject({ defaultDailyTarget: 7100, defaultMaintenanceShare: 1300 });
  });

  it("re-reads the terms after the soft cache TTL, so a worker sees Settings", async () => {
    await updateOperatingDefaults(
      { defaultDailyTarget: 7000, defaultMaintenanceShare: 1200, reason: "adjusted defaults" },
      manager,
    );
    expect((await operatingTerms()).defaultDailyTarget).toBe(7000);

    // Another process wrote the row; this one still holds the soft cache.
    await db.operation.update({
      where: { fleetId: LEGACY_FLEET_ID },
      data: { defaultDailyTarget: 8000 },
    });
    expect((await operatingTerms()).defaultDailyTarget).toBe(7000);

    const started = Date.now();
    setOperatingTermsClockForTests(() => started + OPERATING_TERMS_CACHE_TTL_MS + 1);
    expect((await operatingTerms()).defaultDailyTarget).toBe(8000);
  });

  it("is the manager's to change, and names who changed it", async () => {
    const partner = await createPartner();
    await expect(
      updateOperatingDefaults(
        { defaultDailyTarget: 7000, defaultMaintenanceShare: 1200, reason: "adjusted defaults" },
        partner,
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });

    await updateOperatingDefaults(
      { defaultDailyTarget: 7000, defaultMaintenanceShare: 1200, reason: "adjusted defaults" },
      manager,
    );
    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Operation", action: "UPDATE" },
      orderBy: { occurredAt: "desc" },
    });
    expect(event.actorId).toBe(manager.id);
  });
});

describe("the zone, the currency and the peg", () => {
  it("are read from the row: a zone stored there moves the business day", async () => {
    // 23:30 in UTC on the 7th is already the 8th in UTC+1.
    const late = new Date("2026-09-07T23:30:00Z");
    expect(await currentBusinessDay(late)).toBe(toBusinessDay("2026-09-08"));

    await updateOperatingStructure({ ...PEGGED, timeZone: "UTC", reason: "moved" }, manager);
    expect((await operatingTerms()).timeZone).toBe("UTC");
    expect(await currentBusinessDay(late)).toBe(toBusinessDay("2026-09-07"));
  });

  it("are changed with a reason, on the trail with the row before and after", async () => {
    await updateOperatingStructure(
      {
        ...PEGGED,
        timeZone: "America/Sao_Paulo",
        fixedRate: { ...PEGGED.fixedRate, scaledRate: 656_000_000 },
        reason: "a new agreement",
      },
      manager,
    );
    const [event] = (await trailOf("Operation", LEGACY_FLEET_ID)).filter(
      (entry) => entry.action === "UPDATE",
    );
    expect(event?.reason).toBe("a new agreement");
    expect(event?.actor?.id).toBe(manager.id);
    expect(event?.before).toMatchObject({ timeZone: OPERATION.timeZone, pegScaled: "655957000" });
    expect(event?.after).toMatchObject({ timeZone: "America/Sao_Paulo", pegScaled: "656000000" });
    expect((await operatingTerms()).fixedRate?.scaledRate).toBe(656_000_000);
  });

  it("take the peg off, and put it back", async () => {
    await updateOperatingStructure({ ...PEGGED, fixedRate: null, reason: "no peg" }, manager);
    const row = await db.operation.findFirstOrThrow();
    expect(row.foreignCurrencyCode).toBeNull();
    expect(row.pegScaled).toBeNull();
    expect((await operatingTerms()).fixedRate).toBeUndefined();

    await updateOperatingStructure(PEGGED, manager);
    expect((await operatingTerms()).fixedRate).toEqual(PEGGED.fixedRate);
  });

  it("refuse a zone nobody knows, on its field", async () => {
    await expect(
      updateOperatingStructure({ ...PEGGED, timeZone: "Mars/Olympus" }, manager),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "validation.timeZoneUnknown",
      params: { field: "timeZone" },
    });
    expect((await db.operation.findFirstOrThrow()).timeZone).toBe(OPERATION.timeZone);
  });

  it("let the currency change while the books hold no amount", async () => {
    expect(await structureIsFixed()).toBe(false);
    await updateOperatingStructure(
      {
        timeZone: "America/Sao_Paulo",
        currency: { code: "BRL", minorUnitExponent: 2 },
        fixedRate: null,
        reason: "a new fleet",
      },
      manager,
    );
    expect((await operatingTerms()).currency).toEqual({ code: "BRL", minorUnitExponent: 2 });
  });

  it("refuse a new currency once an amount is recorded, and say why on its field", async () => {
    await createMotorcycle();
    expect(await structureIsFixed()).toBe(true);
    for (const currency of [
      { code: "EUR", minorUnitExponent: 0 },
      { code: OPERATION.currency.code, minorUnitExponent: 2 },
    ]) {
      await expect(
        updateOperatingStructure({ ...PEGGED, currency, fixedRate: null }, manager),
      ).rejects.toMatchObject({
        code: "INVALID_INPUT",
        messageKey: "validation.currencyFixedOnceMoneyExists",
        params: { field: "currencyCode" },
      });
    }
    expect((await db.operation.findFirstOrThrow()).currencyCode).toBe(OPERATION.currency.code);

    // The peg still changes: it converts what is sent from now on.
    await updateOperatingStructure(
      { ...PEGGED, fixedRate: { ...PEGGED.fixedRate, scaledRate: 656_000_000 } },
      manager,
    );
    expect((await operatingTerms()).fixedRate?.scaledRate).toBe(656_000_000);
  });

  it("refuse a new zone once an amount is recorded, and say why on its field", async () => {
    await createMotorcycle();
    expect(await structureIsFixed()).toBe(true);
    await expect(
      updateOperatingStructure({ ...PEGGED, timeZone: "UTC" }, manager),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "validation.timeZoneFixedOnceMoneyExists",
      params: { field: "timeZone" },
    });
    expect((await db.operation.findFirstOrThrow()).timeZone).toBe(OPERATION.timeZone);
    expect((await operatingTerms()).timeZone).toBe(OPERATION.timeZone);

    // The same zone, sent back with the form, is no change.
    await updateOperatingStructure({ ...PEGGED, fixedRate: null, reason: "no peg" }, manager);
    expect((await operatingTerms()).fixedRate).toBeUndefined();
  });

  it("refuse a revert that would move the zone once an amount is recorded", async () => {
    await updateOperatingStructure({ ...PEGGED, timeZone: "UTC", reason: "moved" }, manager);
    const [update] = (await trailOf("Operation", LEGACY_FLEET_ID)).filter(
      (entry) => entry.action === "UPDATE",
    );
    await createMotorcycle();
    await expect(revertChange(update!.id, "moved back", manager)).rejects.toMatchObject({
      messageKey: "validation.timeZoneFixedOnceMoneyExists",
    });
    expect((await db.operation.findFirstOrThrow()).timeZone).toBe("UTC");
  });

  it("are the manager's to change", async () => {
    const partner = await createPartner();
    await expect(updateOperatingStructure(PEGGED, partner)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });

  it("are put back by a revert, through the same checks", async () => {
    await updateOperatingStructure({ ...PEGGED, timeZone: "UTC", reason: "moved" }, manager);
    const [update] = (await trailOf("Operation", LEGACY_FLEET_ID)).filter(
      (entry) => entry.action === "UPDATE",
    );
    await revertChange(update!.id, "moved back", manager);
    expect((await db.operation.findFirstOrThrow()).timeZone).toBe(OPERATION.timeZone);
    expect((await operatingTerms()).timeZone).toBe(OPERATION.timeZone);
  });
});

describe("the terms a screen is drawn with", () => {
  it("are the stored ones, or the seed's when the row cannot be read", async () => {
    await updateOperatingStructure({ ...PEGGED, timeZone: "UTC", reason: "moved" }, manager);
    expect((await operatingTermsForDisplay()).timeZone).toBe("UTC");

    resetOperatingTermsCache();
    vi.spyOn(db.operation, "findUnique").mockRejectedValueOnce(new Error("connection lost"));
    expect((await operatingTermsForDisplay()).timeZone).toBe(OPERATION.timeZone);

    resetOperatingTermsCache();
    vi.spyOn(db.operation, "findUnique").mockResolvedValueOnce(null);
    await expect(operatingTerms()).rejects.toThrow(/not stored in this database/);
  });
});

describe("the migrate step", () => {
  it("seeds a database with no terms, and never rewrites the ones it holds", async () => {
    await updateOperatingStructure({ ...PEGGED, timeZone: "UTC", reason: "moved" }, manager);
    const events = await db.auditEvent.count({ where: { entityType: "Operation" } });

    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    const row = await db.operation.findFirstOrThrow();
    expect(row.timeZone).toBe("UTC");
    expect(await db.auditEvent.count({ where: { entityType: "Operation" } })).toBe(events);
  });

  it("creates a missing settings row from the defaults, with its creation on the trail", async () => {
    // The owner alone can remove the row; the application holds no DELETE.
    await asOwner(`DELETE FROM fleet_settings`);
    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    const row = await db.fleetSettings.findFirstOrThrow();
    expect(row.missingRevenueRemindAt).toBe(19 * 60);
    const created = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "FleetSettings", action: "CREATE" },
    });
    expect(created.after).toMatchObject({ fleetId: LEGACY_FLEET_ID, catchUpDays: 21 });
  });
});
