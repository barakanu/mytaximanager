import { beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { AppError } from "@mtm/domain/errors";
import { anonymizeDriver } from "../../src/fleet/driver-erasure";
import { getDriver, listDrivers, upsertDriver } from "../../src/fleet/drivers";
import { endAssignment, replaceDriver } from "../../src/fleet/assignments";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { recordRevenue } from "../../src/documents/revenues";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { expectRefusedBy } from "../support/catalogue";
import { TODAY } from "../support/clock";

/**
 * The fleet and the people who ride it, kept consistent with the takings.
 *
 * A motorcycle's service dates decide which days its takings may land on, and
 * an assignment decides whose takings they are. Every correction here has to
 * leave both still true.
 */

const DAY = toBusinessDay("2026-09-07");
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const motorcycleInput = (overrides: Partial<Parameters<typeof upsertMotorcycle>[0]> = {}) => ({
  number: 1,
  make: "Test",
  model: "Kinetic",
  plate: null,
  status: "ACTIVE" as const,
  acquiredOn: toBusinessDay("2026-01-01"),
  enteredServiceOn: toBusinessDay("2026-01-05"),
  leftServiceOn: null,
  purchasePrice: 500_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  notes: null,
  reason: "corrected",
  ...overrides,
});

describe("a motorcycle's record", () => {
  it("refuses a fleet number another motorcycle already carries, by name", async () => {
    await createMotorcycle({ number: 4 });
    await expect(
      upsertMotorcycle(motorcycleInput({ number: 4 }), manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "motorcycle.numberTaken", params: { number: 4 } });
  });

  it("never lets an edit of the service dates and takings outside them both land", async () => {
    // Raced on purpose: the entry for the 7th and the edit moving the start to
    // the 8th are judged at the same moment. Either may win; both may not.
    for (let round = 0; round < 5; round += 1) {
      const motorcycle = await createMotorcycle({ number: 20 + round });
      const [entry, edit] = await Promise.allSettled([
        recordRevenue(
          {
            clientMutationId: mutationId(),
            motorcycleId: motorcycle.id,
            date: DAY,
            amount: 6_000,
            type: "FULL_DAY",
          },
          manager,
        ),
        upsertMotorcycle(
          motorcycleInput({
            id: motorcycle.id,
            number: 20 + round,
            enteredServiceOn: toBusinessDay("2026-09-08"),
            reason: "corrected",
          }),
          manager,
          TODAY,
        ),
      ]);
      expect([entry.status, edit.status]).not.toEqual(["fulfilled", "fulfilled"]);
    }
  });

  it("refuses service dates that would leave recorded takings outside them", async () => {
    const motorcycle = await createMotorcycle({ number: 2 });
    await recordRevenue(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 6_000,
        type: "FULL_DAY",
      },
      manager,
    );

    await expect(
      upsertMotorcycle(
        motorcycleInput({
          id: motorcycle.id,
          number: 2,
          enteredServiceOn: toBusinessDay("2026-09-08"),
          reason: "corrected",
        }),
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.revenueOutsideService" });
    await expect(
      upsertMotorcycle(
        motorcycleInput({
          id: motorcycle.id,
          number: 2,
          status: "SOLD",
          leftServiceOn: toBusinessDay("2026-09-06"),
          reason: "corrected",
        }),
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.revenueOutsideService" });

    // Dates that still cover the takings are fine.
    await upsertMotorcycle(
      motorcycleInput({
        id: motorcycle.id,
        number: 2,
        status: "SOLD",
        leftServiceOn: DAY,
        reason: "corrected",
      }),
      manager,
      TODAY,
    );
    const stored = await db.motorcycle.findUniqueOrThrow({ where: { id: motorcycle.id } });
    expect(stored.status).toBe("SOLD");
    expect(stored.model).toBe("Kinetic");
  });

  // The form refuses this by `validation.exitBeforeAcquisition`, but a
  // motorcycle bought and never put into service has no service date for the
  // older rules to compare the exit with, so the last word is the database's.
  // Nothing reads the impossible window today; the books of record must still
  // not hold a fleet row that contradicts itself.
  it("refuses a motorcycle that left the fleet before it was bought", async () => {
    await expectRefusedBy(
      upsertMotorcycle(
        motorcycleInput({
          number: 10,
          status: "SOLD",
          acquiredOn: toBusinessDay("2026-02-01"),
          enteredServiceOn: null,
          leftServiceOn: toBusinessDay("2026-01-01"),
        }),
        manager,
        TODAY,
      ),
      "motorcycles_lifecycle_is_coherent",
    );
    expect(await db.motorcycle.count({ where: { number: 10 } })).toBe(0);

    // The same dates the right way round are an ordinary purchase never ridden.
    await upsertMotorcycle(
      motorcycleInput({
        number: 10,
        status: "SOLD",
        acquiredOn: toBusinessDay("2026-01-01"),
        enteredServiceOn: null,
        leftServiceOn: toBusinessDay("2026-02-01"),
      }),
      manager,
      TODAY,
    );
    expect(await db.motorcycle.count({ where: { number: 10 } })).toBe(1);
  });

  it("ends the assignment of a motorcycle that leaves the fleet, on the day it leaves", async () => {
    const motorcycle = await createMotorcycle({ number: 3 });
    const driver = await createDriver("Rider");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: toBusinessDay("2026-02-01") },
      manager,
      TODAY,
    );

    await upsertMotorcycle(
      motorcycleInput({
        id: motorcycle.id,
        number: 3,
        status: "SOLD",
        leftServiceOn: DAY,
        reason: "corrected",
      }),
      manager,
      TODAY,
    );

    const assignment = await db.assignment.findFirstOrThrow({ where: { driverId: driver.id } });
    expect(assignment.endsOn).toEqual(businessDayToDate(DAY));
  });
});

describe("a driver's record", () => {
  it("requires a leaving date for a driver who left, and ends their assignment on it", async () => {
    const motorcycle = await createMotorcycle({ number: 5 });
    const driver = await createDriver("Leaving");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: toBusinessDay("2026-02-01") },
      manager,
      TODAY,
    );
    const base = {
      id: driver.id,
      name: "Leaving",
      phone: "+000",
      hasLicence: true,
      joinedOn: toBusinessDay("2026-01-01"),
      notes: "kept",
    };

    await expect(
      upsertDriver({ ...base, status: "LEFT", reason: "leaving" }, manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });

    await upsertDriver(
      { ...base, status: "LEFT", leftOn: DAY, reason: "left the fleet" },
      manager,
      TODAY,
    );

    const [listed] = await listDrivers({ limit: 50 }, TODAY);
    expect(listed?.leftOn).toBe(DAY);
    expect(listed?.notes).toBe("kept");
    expect(listed?.currentAssignment).toBeNull();
    expect((await getDriver(listed!.id, TODAY)).assignments[0]?.endsOn).toBe(DAY);

    // The motorcycle is free for the next rider from the following day.
    const next = await createDriver("Next");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: next.id, startsOn: addDays(DAY, 1) },
      manager,
      TODAY,
    );
  });

  it("lists a driver's current ride however long the history, and shows the history on their page", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    const driver = await createDriver("Rider");
    // Twelve closed rides of two days each, then the current one.
    for (let index = 0; index < 12; index += 1) {
      const startsOn = addDays(toBusinessDay("2026-02-01"), index * 3);
      await putRide(
        {
          motorcycleId: motorcycle.id,
          driverId: driver.id,
          startsOn,
          endsOn: addDays(startsOn, 1),
        },
        manager,
        TODAY,
      );
    }
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: toBusinessDay("2026-04-01") },
      manager,
      TODAY,
    );

    const [listed] = await listDrivers({ limit: 50 }, TODAY);
    expect(listed?.assignmentCount).toBe(13);
    expect(listed?.currentAssignment).toMatchObject({
      motorcycleNumber: 6,
      since: toBusinessDay("2026-04-01"),
    });
    // The roster carries no rides: a list cut to the latest few would still
    // read every one of them (Prisma cuts a nested `take` after the query).
    expect(listed).not.toHaveProperty("assignments");

    const rides = (await getDriver(driver.id, TODAY)).assignments.map((item) => item.startsOn);
    expect(rides).toHaveLength(13);
    expect(rides.slice(0, 3)).toEqual([
      "2026-04-01",
      addDays(toBusinessDay("2026-02-01"), 33),
      addDays(toBusinessDay("2026-02-01"), 30),
    ]);
  });

  it("drops a leaving date from a driver who is not marked as gone", async () => {
    const driver = await createDriver("Back");
    await upsertDriver(
      {
        id: driver.id,
        name: "Back",
        hasLicence: false,
        status: "ACTIVE",
        joinedOn: toBusinessDay("2026-01-01"),
        leftOn: DAY,
        reason: "corrected",
      },
      manager,
      TODAY,
    );
    const stored = await db.driver.findUniqueOrThrow({ where: { id: driver.id } });
    expect(stored.leftOn).toBeNull();
  });

  it("refuses to put a driver who has left on a motorcycle", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    const driver = await db.driver.create({
      data: {
        name: "Gone",
        joinedOn: businessDayToDate(toBusinessDay("2026-01-01")),
        status: "LEFT",
        leftOn: businessDayToDate(DAY),
      },
    });
    await expect(
      putRide({ motorcycleId: motorcycle.id, driverId: driver.id, startsOn: DAY }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "driver.cannotAssignLeft" });
  });

  it("closes an assignment left open when a driver is anonymised", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const driver = await createDriver("Legacy");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: toBusinessDay("2026-02-01") },
      manager,
      TODAY,
    );
    // A record from before leaving closed assignments: marked LEFT, still assigned.
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: businessDayToDate(DAY) },
    });

    await anonymizeDriver(driver.id, manager, new Date());

    const assignment = await db.assignment.findFirstOrThrow({ where: { driverId: driver.id } });
    expect(assignment.endsOn).toEqual(businessDayToDate(DAY));
  });
});

describe("ending an assignment", () => {
  async function assigned(number: number, startsOn = toBusinessDay("2026-02-01")) {
    const motorcycle = await createMotorcycle({ number });
    const driver = await createDriver(`Rider ${number}`);
    await putRide({ motorcycleId: motorcycle.id, driverId: driver.id, startsOn }, manager, TODAY);
    const assignment = await db.assignment.findFirstOrThrow({ where: { driverId: driver.id } });
    return { motorcycle, driver, assignment };
  }

  it("refuses an end before the start, and one ahead of the calendar", async () => {
    const { assignment } = await assigned(8);
    await expect(
      endAssignment(
        { id: assignment.id, endsOn: toBusinessDay("2026-01-15"), reason: "ended" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.endBeforeStart",
    });
    const today = TODAY;
    await expect(
      endAssignment(
        { id: assignment.id, endsOn: addDays(today, 3), reason: "ended" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
    });
  });

  it("corrects the end of an ended assignment, but never onto the next rider's days", async () => {
    const { motorcycle, assignment } = await assigned(9);
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-05-31"), reason: "ended" },
      manager,
      TODAY,
    );
    const next = await createDriver("After");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: next.id, startsOn: toBusinessDay("2026-06-01") },
      manager,
      TODAY,
    );

    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-05-20"), reason: "ended" },
      manager,
      TODAY,
    );
    const corrected = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(dateToBusinessDay(corrected.endsOn!)).toBe("2026-05-20");

    await expect(
      endAssignment(
        { id: assignment.id, endsOn: toBusinessDay("2026-06-10"), reason: "ended" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({
      messageKey: "driver.overlapError",
    });
  });

  it("never carries a ride past the day the motorcycle left the fleet", async () => {
    const { motorcycle, assignment } = await assigned(10);
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-05-31"), reason: "ended" },
      manager,
      TODAY,
    );
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(toBusinessDay("2026-06-15")) },
    });

    await expect(
      endAssignment(
        { id: assignment.id, endsOn: toBusinessDay("2026-06-16"), reason: "extended" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.assignmentAfterExit" });
    // Up to its last day, it may still be corrected.
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-06-15"), reason: "rode to the end" },
      manager,
      TODAY,
    );
    const stored = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(dateToBusinessDay(stored.endsOn!)).toBe("2026-06-15");
  });

  it("never carries a ride past the day the driver left", async () => {
    const { driver, assignment } = await assigned(11);
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-05-31"), reason: "ended" },
      manager,
      TODAY,
    );
    await db.driver.update({
      where: { id: driver.id },
      data: { status: "LEFT", leftOn: businessDayToDate(toBusinessDay("2026-06-15")) },
    });

    await expect(
      endAssignment(
        { id: assignment.id, endsOn: toBusinessDay("2026-06-16"), reason: "extended" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.cannotAssignLeft" });
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-06-10"), reason: "shorter" },
      manager,
      TODAY,
    );
    const stored = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(dateToBusinessDay(stored.endsOn!)).toBe("2026-06-10");
  });
});

describe("putting a driver on a motorcycle", () => {
  it("refuses a period that overlaps another driver's, in the reader's language", async () => {
    const motorcycle = await createMotorcycle();
    const first = await createDriver("First rider");
    const second = await createDriver("Second rider");

    // A later rider already covers May; an earlier open ride would run into
    // those days. `replaceDriver` is a handover, not a second open ride, so
    // the overlap the database refuses is this backdated one.
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: toBusinessDay("2026-09-08"),
        endsOn: null,
      },
      manager,
      TODAY,
    );

    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: second.id,
          startsOn: toBusinessDay("2026-09-01"),
          reason: "backdated handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toSatisfy(
      (error) =>
        error instanceof AppError &&
        error.code === "CONFLICT" &&
        error.messageKey === "driver.overlapError",
    );
  });

  it("names the most recent open assignment as the current one", async () => {
    const older = await createMotorcycle({ number: 1 });
    const newer = await createMotorcycle({ number: 2 });
    const driver = await createDriver("Rider");

    await putRide(
      {
        motorcycleId: older.id,
        driverId: driver.id,
        startsOn: toBusinessDay("2026-09-01"),
        endsOn: null,
      },
      manager,
      TODAY,
    );
    await putRide(
      {
        motorcycleId: newer.id,
        driverId: driver.id,
        startsOn: toBusinessDay("2026-09-10"),
        endsOn: null,
      },
      manager,
      TODAY,
    );

    const [listed] = await listDrivers({ limit: 50 }, TODAY);
    expect(listed?.currentAssignment?.motorcycleNumber).toBe(2);
  });

  it("accepts a handover once the previous assignment is closed", async () => {
    const motorcycle = await createMotorcycle();
    const first = await createDriver("First rider");
    const second = await createDriver("Second rider");

    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: toBusinessDay("2026-09-01"),
        endsOn: null,
      },
      manager,
      TODAY,
    );
    const [open] = await db.assignment.findMany({ where: { motorcycleId: motorcycle.id } });
    await endAssignment(
      { id: open!.id, endsOn: toBusinessDay("2026-09-05"), reason: "ended" },
      manager,
      TODAY,
    );

    await expect(
      putRide(
        {
          motorcycleId: motorcycle.id,
          driverId: second.id,
          startsOn: toBusinessDay("2026-09-06"),
          endsOn: null,
        },
        manager,
        TODAY,
      ),
    ).resolves.toBeUndefined();
  });
});
