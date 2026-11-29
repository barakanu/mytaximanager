import { beforeEach, describe, expect, it } from "vitest";
import { addDays, businessDayToDate, dateToBusinessDay, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { dayStatus } from "../../src/documents/day-status";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { standDownsOf, standDownsOn } from "../../src/fleet/stand-down-records";
import {
  correctStandDown,
  declareStandDown,
  returnToService,
  voidStandDown,
} from "../../src/fleet/stand-downs";
import {
  createManager,
  createMotorcycle,
  createPartner,
  createRider,
  db,
  resetDatabase,
  trailOf,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * A motorcycle off the road over a period:
 * declared once, from a day that has happened; ended by its last day;
 * corrected in place with a reason; voided when declared by mistake; and
 * never overlapping another of the same motorcycle.
 */

const day = toBusinessDay;
// Tuesday 8 September 2026: well inside the service of every motorcycle below.
const TUESDAY = day("2026-09-08");
const FRIDAY = day("2026-09-11");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

/** A motorcycle somebody rides, so that a day it is not stood down is due. */
async function ridden(number = 1) {
  const motorcycle = await createMotorcycle({ number });
  await createRider(motorcycle.id, `Rider ${number}`);
  return motorcycle;
}

describe("declaring a stand-down", () => {
  it("writes it with its author, on the trail, and every screen stops asking", async () => {
    const motorcycle = await ridden();
    const { id } = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "REPAIR", notes: "Clutch" },
      manager,
      TODAY,
    );

    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({
      id,
      startsOn: TUESDAY,
      endsOn: null,
      reason: "REPAIR",
      notes: "Clutch",
      createdBy: { id: manager.id },
      voidedAt: null,
    });
    const trail = await trailOf("MotorcycleStandDown", id);
    expect(trail.map((event) => [event.action, event.reason, event.actor?.id])).toEqual([
      ["CREATE", null, manager.id],
    ]);

    const [row] = await dayStatus(FRIDAY);
    expect(row?.expectation).toMatchObject({
      kind: "STOOD_DOWN",
      reason: "REPAIR",
      since: TUESDAY,
    });
    expect((await standDownsOn(TODAY)).get(motorcycle.id)).toMatchObject({ id });
    expect((await standDownsOn(addDays(TUESDAY, -1))).get(motorcycle.id)).toBeUndefined();
  });

  it("refuses a second period over days the first already covers, both ends included", async () => {
    const motorcycle = await ridden();
    await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, endsOn: FRIDAY, reason: "REPAIR" },
      manager,
      TODAY,
    );
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: FRIDAY, reason: "PAPERS" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT", messageKey: "standDown.overlap" });
    // The next day is free.
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: addDays(FRIDAY, 1), reason: "PAPERS" },
        manager,
        TODAY,
      ),
    ).resolves.toMatchObject({ id: expect.any(String) });
    // An open period runs for ever: nothing after it may start.
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: TODAY, reason: "OTHER", notes: "Flood" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "standDown.overlap" });
  });

  it("refuses a period outside the motorcycle's time in the fleet", async () => {
    const motorcycle = await ridden();
    // Bought on 1 January 2026.
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: day("2025-12-31"), reason: "PAPERS" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "standDown.outsideFleet", params: { number: 1 } });

    await db.motorcycle.update({
      where: { id: motorcycle.id },
      data: { status: "SOLD", leftServiceOn: businessDayToDate(FRIDAY) },
    });
    // Left on the Friday: open, or ending after it, the period would outlive it.
    for (const endsOn of [null, addDays(FRIDAY, 1)]) {
      await expect(
        declareStandDown(
          { motorcycleId: motorcycle.id, startsOn: TUESDAY, endsOn, reason: "REPAIR" },
          manager,
          TODAY,
        ),
      ).rejects.toMatchObject({ messageKey: "standDown.outsideFleet" });
    }
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: TUESDAY, endsOn: FRIDAY, reason: "REPAIR" },
        manager,
        TODAY,
      ),
    ).resolves.toBeTruthy();
  });

  it("refuses a day that has not come, a last day before the first, and a partner", async () => {
    const motorcycle = await ridden();
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: addDays(TODAY, 1), reason: "REPAIR" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate", params: { field: "startsOn" } });
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: FRIDAY, endsOn: TUESDAY, reason: "REPAIR" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "validation.endBeforeStart" });
    const partner = await createPartner();
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "REPAIR" },
        partner,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await db.motorcycleStandDown.count()).toBe(0);
  });

  it("names a motorcycle that is not there", async () => {
    await expect(
      declareStandDown(
        {
          motorcycleId: "00000000-0000-7000-8000-00000000abcd",
          startsOn: TUESDAY,
          reason: "REPAIR",
        },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "motorcycle.one" } });
  });
});

describe("ending, correcting and voiding one", () => {
  async function declared() {
    const motorcycle = await ridden();
    const { id } = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "REPAIR" },
      manager,
      TODAY,
    );
    return { motorcycle, id };
  }

  it("ends it when the motorcycle is back, as a fact that asks no reason", async () => {
    const { motorcycle, id } = await declared();
    // First day back ends the stand-down the day before.
    await returnToService({ id, backOn: addDays(FRIDAY, 1), completeTask: false }, manager, TODAY);

    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored?.endsOn).toBe(FRIDAY);
    const [, ended] = await trailOf("MotorcycleStandDown", id);
    expect(ended).toMatchObject({ action: "UPDATE", reason: null });
    expect(ended?.after).toMatchObject({ endsOn: expect.stringMatching(/^2026-09-11/) });
    // Back on the road the day after.
    const [row] = await dayStatus(addDays(FRIDAY, 3));
    expect(row?.expectation.kind).toBe("DUE");

    await expect(
      returnToService({ id, backOn: addDays(TUESDAY, -1), completeTask: false }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "standDown.backBeforeStart" });
    await expect(
      returnToService({ id, backOn: addDays(TODAY, 1), completeTask: false }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate" });
  });

  it("corrects its days, reason and note in place, and says why", async () => {
    const { motorcycle, id } = await declared();
    await correctStandDown(
      {
        id,
        startsOn: addDays(TUESDAY, -1),
        endsOn: FRIDAY,
        reason: "ACCIDENT",
        notes: "Hit by a car",
        changeReason: "It was an accident",
      },
      manager,
      TODAY,
    );
    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({
      startsOn: addDays(TUESDAY, -1),
      endsOn: FRIDAY,
      reason: "ACCIDENT",
      notes: "Hit by a car",
    });
    const [, corrected] = await trailOf("MotorcycleStandDown", id);
    expect(corrected).toMatchObject({ action: "UPDATE", reason: "It was an accident" });
    expect(corrected?.before).toMatchObject({ reason: "REPAIR" });
    expect(corrected?.after).toMatchObject({ reason: "ACCIDENT" });

    await expect(
      correctStandDown(
        { id, startsOn: TUESDAY, reason: "REPAIR", changeReason: "  " },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });
  });

  it("voids one declared by mistake: it never happened, and cannot be corrected", async () => {
    const { motorcycle, id } = await declared();
    await voidStandDown({ id, reason: "Wrong motorcycle" }, manager);

    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({ voidReason: "Wrong motorcycle", voidedAt: expect.any(Date) });
    const [, voided] = await trailOf("MotorcycleStandDown", id);
    expect(voided).toMatchObject({ action: "VOID", reason: "Wrong motorcycle", lineageId: id });
    const [row] = await dayStatus(FRIDAY);
    expect(row?.expectation.kind).toBe("DUE");
    expect((await standDownsOn(TODAY)).get(motorcycle.id)).toBeUndefined();

    await expect(voidStandDown({ id, reason: "again" }, manager)).rejects.toMatchObject({
      messageKey: "standDown.voided",
    });
    await expect(
      returnToService({ id, backOn: FRIDAY, completeTask: false }, manager, TODAY),
    ).rejects.toMatchObject({
      messageKey: "standDown.voided",
    });
    // A voided period holds no days: another may take them.
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "PAPERS" },
        manager,
        TODAY,
      ),
    ).resolves.toBeTruthy();
  });

  it("names one that is not there", async () => {
    await expect(
      returnToService(
        { id: "00000000-0000-7000-8000-00000000abcd", backOn: FRIDAY, completeTask: false },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", params: { what: "standDown.one" } });
  });
});

describe("reverting a change to a stand-down", () => {
  it("puts a correction back, and a void back as a live period", async () => {
    const motorcycle = await ridden();
    const { id } = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "REPAIR" },
      manager,
      TODAY,
    );
    await correctStandDown(
      { id, startsOn: TUESDAY, reason: "PAPERS", changeReason: "papers, not the garage" },
      manager,
      TODAY,
    );
    const update = (await trailOf("MotorcycleStandDown", id)).find(
      (event) => event.action === "UPDATE",
    )!;
    await revertChange(update.id, "it was the garage", manager);
    expect((await standDownsOf(motorcycle.id))[0]?.reason).toBe("REPAIR");

    await voidStandDown({ id, reason: "declared by mistake" }, manager);
    const voided = (await trailOf("MotorcycleStandDown", id)).find(
      (event) => event.action === "VOID",
    )!;
    await revertChange(voided.id, "it was at the garage after all", manager);
    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({ voidedAt: null, voidReason: null, reason: "REPAIR" });
    expect((await trailOf("MotorcycleStandDown", id)).map((event) => event.action)).toEqual([
      "CREATE",
      "UPDATE",
      "REVERT",
      "VOID",
      "REVERT",
    ]);
  });

  it("refuses to bring a voided period back over days another now holds", async () => {
    const motorcycle = await ridden();
    const { id } = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "REPAIR" },
      manager,
      TODAY,
    );
    await voidStandDown({ id, reason: "declared by mistake" }, manager);
    await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: FRIDAY, reason: "PAPERS" },
      manager,
      TODAY,
    );
    const voided = (await trailOf("MotorcycleStandDown", id)).find(
      (event) => event.action === "VOID",
    )!;
    await expect(revertChange(voided.id, "undo", manager)).rejects.toMatchObject({
      messageKey: "standDown.overlap",
    });
  });
});

describe("a motorcycle leaving the fleet", () => {
  it("ends the stand-down it is in on the day it leaves", async () => {
    const motorcycle = await ridden(4);
    const { id } = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "ACCIDENT" },
      manager,
      TODAY,
    );
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 4,
        make: "Test",
        model: null,
        plate: null,
        status: "ACTIVE",
        acquiredOn: day("2026-01-01"),
        enteredServiceOn: day("2026-01-05"),
        leftServiceOn: FRIDAY,
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "written off after the accident",
      },
      manager,
      TODAY,
    );
    const stored = await db.motorcycleStandDown.findUniqueOrThrow({ where: { id } });
    expect(dateToBusinessDay(stored.endsOn!)).toBe(FRIDAY);
    const [, closed] = await trailOf("MotorcycleStandDown", id);
    expect(closed).toMatchObject({
      action: "UPDATE",
      reason: "written off after the accident",
    });
  });
});
