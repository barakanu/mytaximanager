import { beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { dayStatus } from "../../src/documents/day-status";
import { recordRevenue } from "../../src/documents/revenues";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { getDriver, listDrivers, upsertDriver } from "../../src/fleet/drivers";
import {
  correctSuspension,
  declareSuspension,
  endSuspension,
  suspensionsOf,
  voidSuspension,
} from "../../src/fleet/suspensions";
import { performanceReport } from "../../src/reporting/performance";
import {
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * A driver kept off duty over a period. "Suspended" is derived from it and
 * nowhere stored: on those days the driver's motorcycle has nobody on duty —
 * a loss, not an entry owed in their name — and takings recorded then are
 * attributed to nobody.
 */

const day = toBusinessDay;
const MONDAY = day("2026-09-07");
const TUESDAY = day("2026-09-08");
const WEDNESDAY = day("2026-09-09");
const FRIDAY = day("2026-09-11");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** A driver riding motorcycle 1 since January. */
async function riderOnDuty() {
  const motorcycle = await createMotorcycle({ number: 1 });
  const driver = await createRider(motorcycle.id, "Emmy");
  return { motorcycle, driver };
}

describe("suspending a driver", () => {
  it("takes their motorcycle's days off duty: no driver, a loss, and nothing in their name", async () => {
    const { motorcycle, driver } = await riderOnDuty();
    const { id } = await declareSuspension(
      { driverId: driver.id, startsOn: TUESDAY, endsOn: WEDNESDAY, notes: "Late twice" },
      manager,
      TODAY,
    );

    expect((await trailOf("DriverSuspension", id)).map((event) => event.action)).toEqual([
      "CREATE",
    ]);
    const kinds = async (on: typeof MONDAY) => (await dayStatus(on))[0];
    expect((await kinds(MONDAY))?.expectation.kind).toBe("DUE");
    expect(await kinds(TUESDAY)).toMatchObject({
      expectation: { kind: "NO_DRIVER", target: 6_000 },
      driver: null,
    });
    expect((await kinds(WEDNESDAY))?.expectation.kind).toBe("NO_DRIVER");
    expect((await kinds(FRIDAY))?.driver).toMatchObject({ id: driver.id });

    // Takings handed over that day anyway are nobody's.
    const { revenue } = await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: TUESDAY,
        amount: 6_000,
        type: "FULL_DAY",
      },
      manager,
    );
    expect(revenue.driver).toBeNull();

    // The Wednesday owed the target with nobody on duty: lost, not unrecorded.
    const { overall } = await performanceReport(WEDNESDAY, WEDNESDAY);
    expect(overall).toMatchObject({ daysLost: 1, unrecordedDays: 0, adjustedTarget: 6_000 });
    expect(overall.lossesByReason).toEqual([
      { reason: "NO_DRIVER", days: 1, forgoneRevenue: 6_000 },
    ]);
  });

  it("is derived on the roster from the period in force, never stored", async () => {
    const { driver } = await riderOnDuty();
    await declareSuspension({ driverId: driver.id, startsOn: TUESDAY }, manager, TODAY);

    const [listed] = await listDrivers({ limit: 10 }, TODAY);
    expect(listed).toMatchObject({ status: "ACTIVE", suspension: { startsOn: TUESDAY } });
    expect((await listDrivers({ limit: 10 }, MONDAY))[0]?.suspension).toBeNull();
    expect((await getDriver(driver.id, TODAY)).suspensions).toHaveLength(1);
  });

  it("refuses an overlap, a day before they joined, a day to come, and a partner", async () => {
    const { driver } = await riderOnDuty();
    await declareSuspension({ driverId: driver.id, startsOn: TUESDAY }, manager, TODAY);
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: FRIDAY }, manager, TODAY),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "suspension.overlap" });
    // Joined on 1 January 2026.
    await expect(
      declareSuspension(
        { driverId: driver.id, startsOn: day("2025-12-01"), endsOn: day("2025-12-31") },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "suspension.outsideRoster" });
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: addDays(TODAY, 1) }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate" });
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: MONDAY }, await createPartner(), TODAY),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await db.driverSuspension.count()).toBe(1);
  });

  it("refuses a last day before the first, and a driver who is not there", async () => {
    const { driver } = await riderOnDuty();
    await expect(
      declareSuspension(
        { driverId: driver.id, startsOn: WEDNESDAY, endsOn: TUESDAY },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.endBeforeStart" });
    await expect(
      declareSuspension(
        { driverId: "00000000-0000-7000-8000-00000000abcd", startsOn: TUESDAY },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "driver.one" } });
    expect(await db.driverSuspension.count()).toBe(0);
  });

  it("refuses a driver who has left, past the day they left, and an anonymised one", async () => {
    const { driver } = await riderOnDuty();
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: businessDayToDate(FRIDAY) },
    });
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: TUESDAY }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "suspension.outsideRoster" });
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: TUESDAY, endsOn: FRIDAY }, manager, TODAY),
    ).resolves.toBeTruthy();

    await db.driver.update({ where: { id: driver.id }, data: { anonymizedAt: new Date() } });
    await expect(
      declareSuspension({ driverId: driver.id, startsOn: MONDAY, endsOn: MONDAY }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "driver.anonymizedLocked" });
  });
});

describe("ending, correcting, voiding and reverting one", () => {
  it("ends it, corrects it with a reason, voids it, and puts each change back", async () => {
    const { driver } = await riderOnDuty();
    const { id } = await declareSuspension(
      { driverId: driver.id, startsOn: TUESDAY },
      manager,
      TODAY,
    );
    await endSuspension({ id, endsOn: WEDNESDAY }, manager, TODAY);
    await correctSuspension(
      { id, startsOn: MONDAY, endsOn: WEDNESDAY, changeReason: "It began on the Monday" },
      manager,
      TODAY,
    );
    let [stored] = await suspensionsOf(driver.id);
    expect(stored).toMatchObject({ startsOn: MONDAY, endsOn: WEDNESDAY });

    const trail = await trailOf("DriverSuspension", id);
    expect(trail.map((event) => [event.action, event.reason])).toEqual([
      ["CREATE", null],
      ["UPDATE", null],
      ["UPDATE", "It began on the Monday"],
    ]);
    await revertChange(trail[2]!.id, "it was the Tuesday", manager);
    [stored] = await suspensionsOf(driver.id);
    expect(stored?.startsOn).toBe(TUESDAY);

    await voidSuspension({ id, reason: "the wrong driver" }, manager);
    [stored] = await suspensionsOf(driver.id);
    expect(stored?.voidedAt).not.toBeNull();
    expect((await dayStatus(TUESDAY))[0]?.expectation.kind).toBe("DUE");
    await expect(endSuspension({ id, endsOn: FRIDAY }, manager, TODAY)).rejects.toMatchObject({
      messageKey: "suspension.voided",
    });

    const voided = (await trailOf("DriverSuspension", id)).find(
      (event) => event.action === "VOID",
    )!;
    await revertChange(voided.id, "it was them after all", manager);
    [stored] = await suspensionsOf(driver.id);
    expect(stored).toMatchObject({ voidedAt: null, startsOn: TUESDAY, endsOn: WEDNESDAY });
  });

  it("names one that is not there", async () => {
    await expect(
      endSuspension({ id: "00000000-0000-7000-8000-00000000abcd", endsOn: FRIDAY }, manager, TODAY),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "suspension.one" } });
  });

  it("corrects an ended one back to running, and puts a voided one back as voided", async () => {
    const { driver } = await riderOnDuty();
    const { id } = await declareSuspension(
      { driverId: driver.id, startsOn: TUESDAY, endsOn: WEDNESDAY },
      manager,
      TODAY,
    );
    // The correction names no last day: the driver is off duty again from the
    // Thursday on.
    await correctSuspension(
      { id, startsOn: TUESDAY, changeReason: "It is still running" },
      manager,
      TODAY,
    );
    let [stored] = await suspensionsOf(driver.id);
    expect(stored).toMatchObject({ startsOn: TUESDAY, endsOn: null });
    expect((await dayStatus(FRIDAY))[0]?.expectation.kind).toBe("NO_DRIVER");

    // Voided, its void put back, and that put back in turn: voided again, with
    // the words of the void, and the Friday owed by the driver once more.
    await voidSuspension({ id, reason: "the wrong driver" }, manager);
    const voided = (await trailOf("DriverSuspension", id)).find((e) => e.action === "VOID")!;
    await revertChange(voided.id, "it was them after all", manager);
    const revert = (await trailOf("DriverSuspension", id)).find((e) => e.action === "REVERT")!;
    await revertChange(revert.id, "no: the wrong driver", manager);
    [stored] = await suspensionsOf(driver.id);
    expect(stored).toMatchObject({
      startsOn: TUESDAY,
      endsOn: null,
      voidedAt: expect.any(Date),
      voidReason: "the wrong driver",
    });
    expect((await dayStatus(FRIDAY))[0]?.expectation.kind).toBe("DUE");
  });
});

describe("a driver leaving, and then erased", () => {
  it("ends their suspension on the day they leave, and erasure clears its note", async () => {
    const { driver } = await riderOnDuty();
    const { id } = await declareSuspension(
      { driverId: driver.id, startsOn: TUESDAY, notes: "Drunk on duty" },
      manager,
      TODAY,
    );
    await upsertDriver(
      {
        id: driver.id,
        name: "Emmy",
        hasLicence: false,
        status: "LEFT",
        joinedOn: day("2026-01-01"),
        leftOn: FRIDAY,
        reason: "left the fleet",
      },
      manager,
      TODAY,
    );
    const ended = await db.driverSuspension.findUniqueOrThrow({ where: { id } });
    expect(dateToBusinessDay(ended.endsOn!)).toBe(FRIDAY);
    expect((await trailOf("DriverSuspension", id)).at(-1)).toMatchObject({
      action: "UPDATE",
      reason: "left the fleet",
    });
    // The trail kept only whether there was a note: never its words.
    expect(JSON.stringify(await trailOf("DriverSuspension", id))).not.toContain("Drunk");

    await anonymizeDriver(driver.id, manager, new Date());
    expect((await db.driverSuspension.findUniqueOrThrow({ where: { id } })).notes).toBeNull();
  });

  it("does not let them leave before a suspension that only starts after that day", async () => {
    const { driver } = await riderOnDuty();
    const { id } = await declareSuspension(
      { driverId: driver.id, startsOn: day("2026-09-14") },
      manager,
      TODAY,
    );
    await expect(
      upsertDriver(
        {
          id: driver.id,
          name: "Emmy",
          hasLicence: false,
          status: "LEFT",
          joinedOn: day("2026-01-01"),
          leftOn: FRIDAY,
          reason: "left the fleet",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "suspension.outsideRoster" });
    // Nothing moved: not the driver, not the suspension.
    expect(await db.driver.findUniqueOrThrow({ where: { id: driver.id } })).toMatchObject({
      status: "ACTIVE",
      leftOn: null,
    });
    expect((await db.driverSuspension.findUniqueOrThrow({ where: { id } })).endsOn).toBeNull();
  });
});
