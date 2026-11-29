import { beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay as day } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { saveDriverPaper } from "../../src/fleet/driver-papers";
import { listDrivers, upsertDriver } from "../../src/fleet/drivers";
import { createDriver, createManager, db, resetDatabase } from "../support/helpers";
import { TODAY } from "../support/clock";

/** The day the drivers below left: after they joined, before the suite's today. */
const LEFT_ON = day("2026-06-01");

beforeEach(resetDatabase);

describe("anonymizeDriver", () => {
  it("clears personal data and leaves the row", async () => {
    const manager = await createManager();
    const driver = await createDriver("Ada");
    await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "LICENCE",
        reference: "PERM-1",
        notes: "issued in her name",
        expiresOn: day("2027-01-01"),
      },
      manager,
      TODAY,
    );
    await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "OTHER",
        label: "Ada's badge",
        notes: "issued in her name",
        expiresOn: day("2027-06-01"),
      },
      manager,
      TODAY,
    );
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", phone: "+15555550222", notes: "private" },
    });

    await anonymizeDriver(driver.id, manager, new Date());

    const listed = await listDrivers({ limit: 50 }, TODAY);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe("");
    expect(listed[0]?.phone).toBeNull();
    expect(listed[0]?.anonymizedAt).not.toBeNull();

    const stored = await db.driver.findUnique({ where: { id: driver.id } });
    expect(stored?.notes).toBeNull();
    expect(
      await db.driverPaper.findMany({ where: { driverId: driver.id }, orderBy: { kind: "asc" } }),
    ).toMatchObject([
      {
        kind: "LICENCE",
        reference: null,
        notes: null,
        label: null,
        expiresOn: businessDayToDate(day("2027-01-01")),
      },
      {
        kind: "OTHER",
        reference: null,
        notes: null,
        label: "-",
        expiresOn: businessDayToDate(day("2027-06-01")),
      },
    ]);

    const audit = await db.auditEvent.findFirst({
      where: { entityType: "Driver", entityId: driver.id, action: "ANONYMIZE" },
    });
    expect(audit).not.toBeNull();
    const before = audit?.before as Record<string, unknown>;
    expect(before.name).toBeUndefined();
    expect(before.phone).toBeUndefined();
    expect(before.notes).toBeUndefined();
    expect(before.hadName).toBe(true);
    expect(before.hadPhone).toBe(true);
  });

  it("refuses to anonymise a driver who is still active", async () => {
    const manager = await createManager();
    const driver = await createDriver("Still here");
    await expect(anonymizeDriver(driver.id, manager, new Date())).rejects.toMatchObject({
      messageKey: "driver.anonymizeRequiresLeft",
    });
  });

  it("refuses to rewrite an anonymised driver, even with a form every other driver passes", async () => {
    const manager = await createManager();
    const driver = await createDriver("Ada");
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: businessDayToDate(LEFT_ON) },
    });
    await anonymizeDriver(driver.id, manager, new Date());

    await expect(
      upsertDriver(
        {
          id: driver.id,
          name: "Ada again",
          hasLicence: false,
          status: "LEFT",
          joinedOn: day("2026-01-01"),
          leftOn: LEFT_ON,
          reason: "corrected",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.anonymizedLocked" });
    expect(await db.driver.findUniqueOrThrow({ where: { id: driver.id } })).toMatchObject({
      name: "",
      status: "LEFT",
    });
  });

  it("refuses to restore, from the trail, a change made before the erasure", async () => {
    const manager = await createManager();
    const driver = await createDriver("Ada");
    // Recorded as leaving through the form: an UPDATE whose `before` is the
    // driver still riding.
    await upsertDriver(
      {
        id: driver.id,
        name: "Ada",
        hasLicence: false,
        status: "LEFT",
        joinedOn: day("2026-01-01"),
        leftOn: LEFT_ON,
        reason: "left in June",
      },
      manager,
      TODAY,
    );
    await anonymizeDriver(driver.id, manager, new Date());
    const leaving = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Driver", entityId: driver.id, action: "UPDATE" },
    });
    const events = await db.auditEvent.count();

    await expect(revertChange(leaving.id, "she came back", manager)).rejects.toMatchObject({
      messageKey: "driver.anonymizedLocked",
    });
    expect(await db.driver.findUniqueOrThrow({ where: { id: driver.id } })).toMatchObject({
      name: "",
      status: "LEFT",
      leftOn: businessDayToDate(LEFT_ON),
    });
    expect(await db.auditEvent.count()).toBe(events);
  });
});
