import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { upsertOperatingTerms } from "@mtm/database/owner";
import { OPERATION, addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import { recordRevenue } from "../../src/documents/revenues";
import { upsertDriver } from "../../src/fleet/drivers";
import { createLogEntry } from "../../src/fleet/logbook";
import { savePaper } from "../../src/fleet/papers";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { declareStandDown } from "../../src/fleet/stand-downs";
import { closePeriod } from "../../src/ledger/closing";
import type { Actor } from "../../src/shared/actor";
import { earliestRecordedFact } from "../../src/shared/activity-start";
import { describeFailure } from "../../src/shared/failures";
import {
  activityStart,
  calendarBounds,
  resetOperatingTermsCache,
  updateActivityStart,
} from "../../src/shared/terms";
import {
  asOwner,
  createManager,
  createMotorcycle,
  createPartner,
  db,
  mutationId,
  ownerConnectionString,
  resetDatabase,
  restoreSeededTerms,
  trailOf,
} from "../support/helpers";

/**
 * The business's first day (`operations.activityStartsOn`): no fact is dated
 * before it, every calendar stops there, and Settings moves it — earlier
 * freely, later no further than the earliest fact, which a trigger holds too.
 */

let manager: Actor;
const TODAY = toBusinessDay("2026-09-15");
// Before the helpers' motorcycle, bought on 2026-01-01: the database refuses
// a fact before the first day too, whoever writes it.
const START = toBusinessDay("2025-12-01");

beforeEach(async () => {
  await resetDatabase();
  resetOperatingTermsCache();
  manager = await createManager();
  await updateActivityStart({ activityStartsOn: START, reason: "the fleet's first day" }, manager);
});

// The operations row is kept across resets: what a test moved is put back.
afterEach(restoreSeededTerms);
afterAll(restoreSeededTerms);

/** A logbook note on `day`, written straight into the table: the plainest fact of the books. */
function noteOn(day: string) {
  return db.logEntry.create({
    data: { day: businessDayToDate(toBusinessDay(day)), kind: "GENERAL", text: "A note" },
  });
}

describe("moving the first day", () => {
  it("is a change with a reason, on the trail, read at once by this process", async () => {
    await updateActivityStart(
      { activityStartsOn: toBusinessDay("2025-06-01"), reason: "books typed in late" },
      manager,
    );
    expect(await activityStart()).toBe("2025-06-01");
    expect((await calendarBounds()).start).toBe("2025-06-01");
    const [event] = (await trailOf("Operation", LEGACY_FLEET_ID))
      .filter((entry) => entry.action === "UPDATE")
      .slice(-1);
    expect(event?.reason).toBe("books typed in late");
    expect(event?.before).toMatchObject({ activityStartsOn: expect.stringMatching(/^2025-12-01/) });
    expect(event?.after).toMatchObject({ activityStartsOn: expect.stringMatching(/^2025-06-01/) });
  });

  it("moves later up to the earliest fact, and is refused past it, on its field", async () => {
    // Bought on 2026-01-01 and on the road from 2026-02-01: the fleet's
    // history, which bounds nothing. The note is the earliest fact.
    await createMotorcycle({ enteredServiceOn: "2026-02-01" });
    await noteOn("2026-03-01");
    expect(await earliestRecordedFact()).toBe("2026-03-01");
    await updateActivityStart(
      { activityStartsOn: toBusinessDay("2026-03-01"), reason: "x" },
      manager,
    );
    await expect(
      updateActivityStart({ activityStartsOn: toBusinessDay("2026-03-02"), reason: "x" }, manager),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      messageKey: "validation.activityStartAfterAFact",
      params: { field: "activityStartsOn", day: "2026-03-01" },
    });
    expect(await activityStart()).toBe("2026-03-01");
  });

  it("is refused after today", async () => {
    await expect(
      updateActivityStart({ activityStartsOn: toBusinessDay("2099-01-01"), reason: "x" }, manager),
    ).rejects.toMatchObject({
      messageKey: "validation.futureDate",
      params: { field: "activityStartsOn" },
    });
  });

  it("is the manager's to change", async () => {
    const partner = await createPartner();
    await expect(
      updateActivityStart({ activityStartsOn: START, reason: "x" }, partner),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
  });

  it("is put back by a revert, through the same checks", async () => {
    await updateActivityStart(
      { activityStartsOn: toBusinessDay("2025-01-01"), reason: "moved" },
      manager,
    );
    const [update] = (await trailOf("Operation", LEGACY_FLEET_ID))
      .filter((entry) => entry.action === "UPDATE")
      .slice(-1);
    await revertChange(update!.id, "moved back", manager);
    expect(await activityStart()).toBe(START);
  });
});

describe("a fact before the first day", () => {
  const before = addDays(START, -1);

  it("is refused for takings, through the one write path", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      recordRevenue(
        {
          clientMutationId: mutationId(),
          motorcycleId: motorcycle.id,
          date: before,
          amount: OPERATION.defaultDailyTarget,
          type: "FULL_DAY",
          reason: null,
          note: null,
        },
        manager,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.beforeActivityStart",
      params: { day: START },
    });
  });

  it("is not asked of the fleet's history: a motorcycle bought and on the road, a driver riding it", async () => {
    // A fleet opens its books owning a motorcycle bought months before, ridden
    // by a driver who joined then.
    const months = addDays(START, -120);
    const { id: driverId } = await upsertDriver(
      { name: "Ada", hasLicence: true, status: "ACTIVE", joinedOn: months },
      manager,
      TODAY,
    );
    const { id } = await upsertMotorcycle(
      {
        number: 7,
        make: "Test",
        status: "ACTIVE",
        acquiredOn: months,
        enteredServiceOn: addDays(months, 7),
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        riderId: driverId,
      },
      manager,
      TODAY,
    );
    // The ride is as old as the motorcycle on the road; its terms, a setting,
    // are dated within the books, and speak for the days before them too.
    const ride = await db.assignment.findFirstOrThrow({ where: { motorcycleId: id } });
    expect(ride.startsOn).toEqual(businessDayToDate(addDays(months, 7)));
    const terms = await db.motorcycleTerms.findFirstOrThrow({ where: { motorcycleId: id } });
    expect(terms.startsOn).toEqual(businessDayToDate(START));
    // And none of it bounds the first day: it may still move later.
    expect(await earliestRecordedFact()).toBeNull();
  });

  it("is refused for a period declared, judged inside its transaction", async () => {
    const motorcycle = await db.motorcycle.create({
      data: {
        number: 3,
        make: "Test",
        acquiredOn: businessDayToDate(START),
        enteredServiceOn: businessDayToDate(START),
        purchasePrice: 0,
      },
    });
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: before, reason: "REPAIR" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({
      messageKey: "validation.beforeActivityStart",
      params: { field: "startsOn" },
    });
  });

  it("is not asked of a paper, which may be older than the fleet", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      savePaper(
        {
          motorcycleId: motorcycle.id,
          kind: "INSURANCE",
          issuedOn: toBusinessDay("2020-01-01"),
          expiresOn: toBusinessDay("2027-01-01"),
        },
        manager,
        TODAY,
      ),
    ).resolves.toBeDefined();
  });

  it("stops a closing through a day before the activity", async () => {
    await expect(closePeriod(before, manager)).rejects.toMatchObject({
      messageKey: "validation.beforeActivityStart",
    });
  });
});

describe("the database's twin of the check", () => {
  const later = addDays(START, 30);

  /** The first day moved behind this process's back, as another process would move it. */
  async function movedElsewhere(day: string) {
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '${day}'`);
  }

  it("refuses a fact the services judged against a first day since moved later", async () => {
    // This process still holds the first day it read; another one moved it.
    expect(await activityStart()).toBe(START);
    await movedElsewhere(later);
    const day = addDays(START, 10);
    const error = await createLogEntry(
      { day, kind: "GENERAL", text: "A note" },
      manager,
      TODAY,
    ).catch((caught: unknown) => caught);
    // The same refusal the services give, naming the first day as it stands.
    expect(describeFailure(error, "test.activityStart")).toMatchObject({
      kind: "refused",
      code: "INVALID_INPUT",
      messageKey: "validation.beforeActivityStart",
      params: { day: later },
    });
    expect(await db.logEntry.count()).toBe(0);
  });

  it("judges an update only on a day it moves", async () => {
    const note = await noteOn("2026-02-01");
    await movedElsewhere("2026-01-01");
    // Its other columns change freely, its day as it is included.
    await db.logEntry.update({
      where: { id: note.id },
      data: { text: "Other", day: businessDayToDate(toBusinessDay("2026-01-01")) },
    });
    await expect(
      db.logEntry.update({
        where: { id: note.id },
        data: { day: businessDayToDate(toBusinessDay("2025-12-31")) },
      }),
    ).rejects.toThrow(/log_entries_dated_from_the_activity_start/);
  });
});

describe("the migrate step", () => {
  it("starts a new database on its earliest fact, or on the day it is written", async () => {
    await asOwner(`DELETE FROM operations`);
    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    // The row's first day is the database's own today: the insert reads
    // `now()`, which the suite's frozen clock does not move.
    const [row] = await db.$queryRaw<{ day: string }[]>`
      SELECT to_char((now() AT TIME ZONE ${OPERATION.timeZone})::date, 'YYYY-MM-DD') AS day
    `;
    if (!row) throw new Error("the database did not say what day it is");
    resetOperatingTermsCache();
    expect(await activityStart()).toBe(row.day);

    // Books typed in before any terms: nothing to judge them against.
    await asOwner(`DELETE FROM operations`);
    await noteOn("2026-01-01");
    await upsertOperatingTerms(ownerConnectionString(), OPERATION);
    resetOperatingTermsCache();
    expect(await activityStart()).toBe("2026-01-01");
    const created = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Operation", action: "CREATE" },
      orderBy: { occurredAt: "desc" },
    });
    expect(created.after).toMatchObject({ activityStartsOn: "2026-01-01" });
  });
});
