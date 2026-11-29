import { beforeEach, describe, expect, it } from "vitest";
import { addDays, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { endAssignment, replaceDriver, ridersOn } from "../../src/fleet/assignments";
import { upsertDriver } from "../../src/fleet/drivers";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  resetDatabase,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * Handing a motorcycle from one rider to the next.
 *
 * One motorcycle has one rider a day, and an assignment's days include its last
 * one. Ending the previous rider "today" and starting the next one "today" —
 * the answer both forms offered — was refused. A handover ends one the day
 * before the other starts, in one write.
 */

let managerId: string;
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

async function assignmentsOf(motorcycleId: string) {
  const rows = await db.assignment.findMany({
    where: { motorcycleId },
    orderBy: { startsOn: "asc" },
  });
  return rows.map((row) => ({
    driverId: row.driverId,
    startsOn: dateToBusinessDay(row.startsOn),
    endsOn: row.endsOn ? dateToBusinessDay(row.endsOn) : null,
  }));
}

describe("replacing a motorcycle's driver", () => {
  it("hands over on the same day: the previous rider stops the day before", async () => {
    const today = TODAY;
    const motorcycle = await createMotorcycle({ number: 1 });
    const first = await createDriver("Emmy Noether");
    const next = await createDriver("Lise Meitner");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: first.id, startsOn: addDays(today, -10) },
      manager,
      TODAY,
    );

    const outcome = await replaceDriver(
      { motorcycleId: motorcycle.id, driverId: next.id, startsOn: today, reason: "handover" },
      manager,
      TODAY,
    );

    expect(outcome).toBe("handedOver");
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      { driverId: first.id, startsOn: addDays(today, -10), endsOn: addDays(today, -1) },
      { driverId: next.id, startsOn: today, endsOn: null },
    ]);
    const riders = await ridersOn(today);
    expect(riders.get(motorcycle.id)?.driverId).toBe(next.id);
    expect((await ridersOn(addDays(today, -1))).get(motorcycle.id)?.driverId).toBe(first.id);

    const audit = await db.auditEvent.findMany({
      where: { entityType: "Assignment", actorId: managerId },
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
    // The original assignment, its end, and the new one.
    expect(audit.map((event) => event.action)).toEqual(["CREATE", "UPDATE", "CREATE"]);
  });

  it("corrects the rider of an assignment that began on the same day", async () => {
    const day = toBusinessDay("2026-06-01");
    const motorcycle = await createMotorcycle({ number: 2 });
    const wrong = await createDriver("Wrong rider");
    const right = await createDriver("Right rider");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: wrong.id, startsOn: day },
      manager,
      TODAY,
    );

    const outcome = await replaceDriver(
      { motorcycleId: motorcycle.id, driverId: right.id, startsOn: day, reason: "handover" },
      manager,
      TODAY,
    );

    expect(outcome).toBe("corrected");
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      { driverId: right.id, startsOn: day, endsOn: null },
    ]);
  });

  it("assigns a motorcycle nobody rides on that day", async () => {
    const motorcycle = await createMotorcycle({ number: 3 });
    const driver = await createDriver();

    const outcome = await replaceDriver(
      {
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        startsOn: toBusinessDay("2026-03-02"),
        reason: "handover",
      },
      manager,
      TODAY,
    );

    expect(outcome).toBe("assigned");
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      { driverId: driver.id, startsOn: toBusinessDay("2026-03-02"), endsOn: null },
    ]);
  });

  it("gives the new rider the rest of an ended assignment, and no more", async () => {
    const motorcycle = await createMotorcycle({ number: 4 });
    const first = await createDriver("First");
    const next = await createDriver("Next");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: first.id, startsOn: toBusinessDay("2026-04-01") },
      manager,
      TODAY,
    );
    const assignment = await db.assignment.findFirstOrThrow({ where: { driverId: first.id } });
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-04-30"), reason: "ended" },
      manager,
      TODAY,
    );

    await replaceDriver(
      {
        motorcycleId: motorcycle.id,
        driverId: next.id,
        startsOn: toBusinessDay("2026-04-15"),
        reason: "handover",
      },
      manager,
      TODAY,
    );

    expect(await assignmentsOf(motorcycle.id)).toEqual([
      {
        driverId: first.id,
        startsOn: toBusinessDay("2026-04-01"),
        endsOn: toBusinessDay("2026-04-14"),
      },
      {
        driverId: next.id,
        startsOn: toBusinessDay("2026-04-15"),
        endsOn: toBusinessDay("2026-04-30"),
      },
    ]);
  });

  it("refuses a day ahead of the calendar, the same rider, and a driver who left", async () => {
    const today = TODAY;
    const motorcycle = await createMotorcycle({ number: 5 });
    const rider = await createDriver("Rider");
    const gone = await createDriver("Gone");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: rider.id, startsOn: toBusinessDay("2026-02-01") },
      manager,
      TODAY,
    );
    await upsertDriver(
      {
        id: gone.id,
        name: "Gone",
        hasLicence: false,
        status: "LEFT",
        joinedOn: toBusinessDay("2026-01-01"),
        leftOn: toBusinessDay("2026-02-01"),
        reason: "corrected",
      },
      manager,
      TODAY,
    );

    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: rider.id,
          startsOn: addDays(today, 2),
          reason: "handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate" });
    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: rider.id,
          startsOn: toBusinessDay("2026-03-01"),
          reason: "handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.alreadyRiding" });
    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: gone.id,
          startsOn: toBusinessDay("2026-03-01"),
          reason: "handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.cannotAssignLeft" });

    expect(await assignmentsOf(motorcycle.id)).toEqual([
      { driverId: rider.id, startsOn: toBusinessDay("2026-02-01"), endsOn: null },
    ]);
  });

  it("refuses a motorcycle that had already left the fleet", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-05-31T00:00:00Z") },
    });
    const driver = await createDriver();

    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: driver.id,
          startsOn: toBusinessDay("2026-06-01"),
          reason: "handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.assignmentAfterExit" });
  });

  it("ends what it opens on a motorcycle that has left on the day it left", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    const first = await createDriver("Emmy Noether");
    const next = await createDriver("Lise Meitner");
    // Left open by a record written before exits closed assignments.
    await db.assignment.create({
      data: {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: new Date("2026-05-01T00:00:00Z"),
      },
    });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-05-31T00:00:00Z") },
    });

    const outcome = await replaceDriver(
      {
        motorcycleId: motorcycle.id,
        driverId: next.id,
        startsOn: toBusinessDay("2026-05-20"),
        reason: "handover",
      },
      manager,
      TODAY,
    );

    expect(outcome).toBe("handedOver");
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      {
        driverId: first.id,
        startsOn: toBusinessDay("2026-05-01"),
        endsOn: toBusinessDay("2026-05-19"),
      },
      {
        driverId: next.id,
        startsOn: toBusinessDay("2026-05-20"),
        endsOn: toBusinessDay("2026-05-31"),
      },
    ]);
  });

  it("assigns a motorcycle that has left only until the day it left", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-05-31T00:00:00Z") },
    });
    const driver = await createDriver();

    const outcome = await replaceDriver(
      {
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        startsOn: toBusinessDay("2026-05-20"),
        reason: "late",
      },
      manager,
      TODAY,
    );

    expect(outcome).toBe("assigned");
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      {
        driverId: driver.id,
        startsOn: toBusinessDay("2026-05-20"),
        endsOn: toBusinessDay("2026-05-31"),
      },
    ]);
  });

  it("caps a ride on the day a motorcycle left, and refuses an end past that day", async () => {
    const motorcycle = await createMotorcycle({ number: 6 });
    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: new Date("2026-05-31T00:00:00Z") },
    });
    const driver = await createDriver();
    const today = TODAY;

    // The product opens the ride ending on the exit day rather than leaving
    // it open past a motorcycle that is gone.
    await putRide(
      {
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        startsOn: toBusinessDay("2026-05-20"),
      },
      manager,
      today,
    );
    expect(await assignmentsOf(motorcycle.id)).toEqual([
      {
        driverId: driver.id,
        startsOn: toBusinessDay("2026-05-20"),
        endsOn: toBusinessDay("2026-05-31"),
      },
    ]);

    await expect(
      putRide(
        {
          motorcycleId: motorcycle.id,
          driverId: driver.id,
          startsOn: toBusinessDay("2026-05-20"),
          endsOn: toBusinessDay("2026-06-01"),
        },
        manager,
        today,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.alreadyRiding" });

    const ride = await db.assignment.findFirstOrThrow({
      where: { motorcycleId: motorcycle.id },
      select: { id: true },
    });
    await expect(
      endAssignment(
        { id: ride.id, endsOn: toBusinessDay("2026-06-01"), reason: "past the exit" },
        manager,
        today,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.assignmentAfterExit" });
  });

  it("translates a handover onto a later rider's days as an overlap", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const later = await createDriver("Later");
    const earlier = await createDriver("Earlier");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: later.id, startsOn: toBusinessDay("2026-05-01") },
      manager,
      TODAY,
    );

    // Nobody rode it in April, but an open assignment from April would run
    // into May's rider.
    await expect(
      replaceDriver(
        {
          motorcycleId: motorcycle.id,
          driverId: earlier.id,
          startsOn: toBusinessDay("2026-04-01"),
          reason: "handover",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "driver.overlapError" });
  });

  it("serialises two handovers of one motorcycle: one hands over, the other corrects", async () => {
    const today = TODAY;
    const motorcycle = await createMotorcycle({ number: 8 });
    const first = await createDriver("First");
    const second = await createDriver("Second");
    const third = await createDriver("Third");
    await putRide(
      { motorcycleId: motorcycle.id, driverId: first.id, startsOn: addDays(today, -3) },
      manager,
      TODAY,
    );

    const outcomes = await Promise.all([
      replaceDriver(
        { motorcycleId: motorcycle.id, driverId: second.id, startsOn: today, reason: "handover" },
        manager,
        TODAY,
      ),
      replaceDriver(
        { motorcycleId: motorcycle.id, driverId: third.id, startsOn: today, reason: "handover" },
        manager,
        TODAY,
      ),
    ]);

    expect(outcomes.sort()).toEqual(["corrected", "handedOver"]);
    const rows = await assignmentsOf(motorcycle.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      driverId: first.id,
      startsOn: addDays(today, -3),
      endsOn: addDays(today, -1),
    });
    expect(rows[1]?.startsOn).toBe(today);
    expect(rows[1]?.endsOn).toBeNull();
  });
});
