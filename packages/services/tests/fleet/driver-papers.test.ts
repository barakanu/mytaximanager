import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FLEET_SETTINGS, addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import {
  driverPaperAlerts,
  driverPaperBook,
  listDriverPapers,
  restoreDriverPaper,
  saveDriverPaper,
} from "../../src/fleet/driver-papers";
import { getDriver, upsertDriver } from "../../src/fleet/drivers";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import { createDriver, createManager, db, resetDatabase, trailOf } from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * The papers a driver rides under: recorded with an expiry, read as covering
 * them today, never deleted.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const licence = (driverId: string, expiresOn: string | null) =>
  ({
    driverId,
    kind: "LICENCE" as const,
    expiresOn: expiresOn ? toBusinessDay(expiresOn) : null,
  }) as const;

describe("recording a driver's paper", () => {
  it("writes it with a CREATE event, and a new driver with the box ticked holds a licence", async () => {
    const { id } = await upsertDriver(
      {
        name: "Ada",
        hasLicence: true,
        status: "ACTIVE",
        joinedOn: toBusinessDay("2026-01-01"),
      },
      manager,
      TODAY,
    );
    expect((await getDriver(id, TODAY)).hasLicence).toBe(true);
    const [paper] = await listDriverPapers(id, 50);
    expect(paper).toMatchObject({ kind: "LICENCE", expiresOn: null });
    const [event] = await trailOf("DriverPaper", paper!.id);
    expect(event).toMatchObject({ action: "CREATE", actor: { id: manager.id } });
  });

  it("needs a reason to correct, and a renewal is a new row", async () => {
    const driver = await createDriver("Ada");
    const { id } = await saveDriverPaper(licence(driver.id, "2026-10-10"), manager, TODAY);
    await expect(
      saveDriverPaper({ ...licence(driver.id, "2027-10-10"), id }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });

    await saveDriverPaper(
      { ...licence(driver.id, "2027-10-10"), id, reason: "typed the year wrong" },
      manager,
      TODAY,
    );
    const { id: renewed } = await saveDriverPaper(licence(driver.id, "2028-10-10"), manager, TODAY);
    expect((await listDriverPapers(driver.id, 50)).map((paper) => paper.id)).toEqual(
      expect.arrayContaining([id, renewed]),
    );
  });

  it("alerts an active driver with no licence, not one who has left", async () => {
    const missing = await createDriver("Abel");
    const expiring = await createDriver("Bohr");
    await saveDriverPaper(licence(expiring.id, addDays(TODAY, 10)), manager, TODAY);
    const gone = await createDriver("Curie");
    await db.driver.update({ where: { id: gone.id }, data: { status: "LEFT" } });

    const alerts = await driverPaperAlerts(TODAY);
    expect(alerts.map((alert) => [alert.driverId, alert.status])).toEqual([
      [missing.id, "UNKNOWN"],
      [expiring.id, "EXPIRING"],
    ]);

    const covered = await createDriver("Covered");
    await createDriver("Zeno");
    await saveDriverPaper(
      {
        ...licence(covered.id, addDays(TODAY, 400)),
        reference: "PERM-9",
        notes: "filed",
      },
      manager,
      TODAY,
    );
    expect((await driverPaperAlerts(TODAY)).map((alert) => alert.name)).toEqual([
      "Abel",
      "Zeno",
      "Bohr",
    ]);

    await updateFleetSettings(
      {
        expectedDriverPaperKinds: ["LICENCE", "MEDICAL"],
        reason: "the medical is checked on the road",
      },
      manager,
    );
    expect(
      (await driverPaperAlerts(TODAY))
        .filter((alert) => alert.driverId === covered.id)
        .map((alert) => [alert.kind, alert.status]),
    ).toEqual([["MEDICAL", "UNKNOWN"]]);
  });

  it("puts a paper back from its UPDATE", async () => {
    const driver = await createDriver("Ada");
    const { id } = await saveDriverPaper(licence(driver.id, "2026-10-10"), manager, TODAY);
    await saveDriverPaper(
      { ...licence(driver.id, "2027-10-10"), id, reason: "renewed at the counter" },
      manager,
      TODAY,
    );
    const history = await trailOf("DriverPaper", id);
    const update = history.find((event) => event.action === "UPDATE")!;
    await revertChange(update.id, "not yet", manager);
    expect((await listDriverPapers(driver.id, 50))[0]?.expiresOn).toBe("2026-10-10");
  });

  it("keeps a paper with its driver, and lists the row a renewal replaced", async () => {
    const driver = await createDriver("Ada");
    const other = await createDriver("Bohr");
    const { id } = await saveDriverPaper(licence(driver.id, "2026-10-10"), manager, TODAY);
    await expect(
      saveDriverPaper(
        { ...licence(other.id, "2026-10-10"), id, reason: "moved to the other roster" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "errors.INVALID_INPUT" });

    await saveDriverPaper(licence(driver.id, "2028-10-10"), manager, TODAY);
    const book = driverPaperBook(
      await listDriverPapers(driver.id, 50),
      TODAY,
      DEFAULT_FLEET_SETTINGS,
    );
    expect(book.current[0]?.expiresOn).toBe("2028-10-10");
    expect(book.earlier).toHaveLength(1);
    expect(book.earlier[0]?.expiresOn).toBe("2026-10-10");
  });

  it("records an other paper by its label, and refuses one on an anonymised driver", async () => {
    const driver = await createDriver("Ada");
    const { id } = await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "OTHER",
        label: "Badge",
        expiresOn: addDays(TODAY, 40),
      },
      manager,
      TODAY,
    );
    expect((await listDriverPapers(driver.id, 50))[0]).toMatchObject({
      id,
      kind: "OTHER",
      label: "Badge",
    });

    await db.driver.update({ where: { id: driver.id }, data: { status: "LEFT" } });
    await anonymizeDriver(driver.id, manager, new Date());
    await expect(
      saveDriverPaper(
        { ...licence(driver.id, "2027-10-10"), id, reason: "after erasure" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.anonymizedLocked" });
    await expect(
      restoreDriverPaper({
        id: "00000000-0000-4000-8000-000000000001",
        snapshot: { kind: "LICENCE" },
        reason: "put back",
        actor: manager,
        today: TODAY,
      }),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND" });
  });

  it("flags an expired licence, records an issue day, and refuses one the fleet has not reached", async () => {
    const driver = await createDriver("Ada");
    await saveDriverPaper(
      { ...licence(driver.id, addDays(TODAY, -2)), issuedOn: addDays(TODAY, -30) },
      manager,
      TODAY,
    );
    expect((await listDriverPapers(driver.id, 50))[0]?.issuedOn).toBe(addDays(TODAY, -30));
    expect((await driverPaperAlerts(TODAY)).map((alert) => alert.status)).toContain("EXPIRED");

    await expect(
      saveDriverPaper(
        { ...licence(driver.id, addDays(TODAY, 365)), issuedOn: addDays(TODAY, 1) },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { field: "issuedOn" },
    });
    await expect(
      saveDriverPaper(licence("00000000-0000-7000-8000-000000000000", null), manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "errors.NOT_FOUND" });
    await expect(
      restoreDriverPaper({
        id: (await listDriverPapers(driver.id, 1))[0]!.id,
        snapshot: { kind: "LICENCE", issuedOn: addDays(TODAY, 1) },
        reason: "too soon",
        actor: manager,
        today: TODAY,
      }),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { field: "issuedOn" },
    });
    const [paper] = await listDriverPapers(driver.id, 1);
    await restoreDriverPaper({
      id: paper!.id,
      snapshot: {
        kind: "LICENCE",
        issuedOn: addDays(TODAY, -10),
        expiresOn: addDays(TODAY, 200),
        reference: "PERM-2",
        notes: "restored",
      },
      reason: "the dates on the card",
      actor: manager,
      today: TODAY,
    });
    expect((await listDriverPapers(driver.id, 1))[0]).toMatchObject({
      issuedOn: addDays(TODAY, -10),
      expiresOn: addDays(TODAY, 200),
      reference: "PERM-2",
    });

    await restoreDriverPaper({
      id: paper!.id,
      snapshot: { kind: "LICENCE" },
      reason: "the card carried no term",
      actor: manager,
      today: TODAY,
    });
    expect((await listDriverPapers(driver.id, 1))[0]).toMatchObject({
      issuedOn: null,
      expiresOn: null,
      reference: null,
    });
  });
});

describe("the database's own rules on a driver's paper", () => {
  const written = (driverId: string, data: Record<string, unknown>) =>
    db.driverPaper.create({ data: { driverId, kind: "LICENCE", ...data } });

  it("refuses a kind the fleet does not know", async () => {
    const driver = await createDriver("Ada");
    await expect(written(driver.id, { kind: "INSURANCE" })).rejects.toThrow(/kind_known/);
  });

  it("refuses a paper of no named kind without a label, or with a blank one", async () => {
    const driver = await createDriver("Ada");
    await expect(written(driver.id, { kind: "OTHER" })).rejects.toThrow(/other_is_labelled/);
    await expect(written(driver.id, { kind: "OTHER", label: "  " })).rejects.toThrow(
      /other_is_labelled|label_not_blank/,
    );
  });

  it("refuses a term that ends before it starts, and a blank reference", async () => {
    const driver = await createDriver("Ada");
    await expect(
      written(driver.id, {
        issuedOn: businessDayToDate(toBusinessDay("2026-06-01")),
        expiresOn: businessDayToDate(toBusinessDay("2026-05-31")),
      }),
    ).rejects.toThrow(/term_is_coherent/);
    await expect(written(driver.id, { reference: " " })).rejects.toThrow(/reference_not_blank/);
  });
});
