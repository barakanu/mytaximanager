import { beforeEach, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID, type Prisma, isUniqueViolation } from "@mtm/database";
import { OPERATION, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { expectRefusedBy, refusedBy, triggersOn } from "../support/catalogue";
import {
  asOwner,
  createDriver,
  createManager,
  createMotorcycle,
  db,
  FAKE_PASSWORD_HASH,
  literal,
  resetDatabase,
  restoreSeededTerms,
  writtenDebt,
} from "../support/helpers";

/** A full day at the fleet's default target. */
const TARGET = OPERATION.defaultDailyTarget;

/**
 * What a fleet row may say: one driver at a time, dated terms and periods,
 * sane parameters, a coherent lifecycle. Refused at the database, with no
 * service in the way.
 */
beforeEach(resetDatabase);

describe("a motorcycle cannot have two drivers at once", () => {
  it("refuses assignments whose periods overlap", async () => {
    // Without this, a past day's takings would be attributable to two people
    // and the history would stop meaning anything.
    const motorcycle = await createMotorcycle();
    const first = await createDriver("First");
    const second = await createDriver("Second");

    await db.assignment.create({
      data: {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
        endsOn: businessDayToDate(toBusinessDay("2026-03-01")),
      },
    });

    await expectRefusedBy(
      db.assignment.create({
        data: {
          motorcycleId: motorcycle.id,
          driverId: second.id,
          startsOn: businessDayToDate(toBusinessDay("2026-02-01")),
        },
      }),
      "assignments_do_not_overlap",
    );
  });

  it("accepts a handover the day after the previous one ended", async () => {
    const motorcycle = await createMotorcycle();
    const first = await createDriver("First");
    const second = await createDriver("Second");

    await db.assignment.create({
      data: {
        motorcycleId: motorcycle.id,
        driverId: first.id,
        startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
        endsOn: businessDayToDate(toBusinessDay("2026-03-01")),
      },
    });

    const handover = await db.assignment.create({
      data: {
        motorcycleId: motorcycle.id,
        driverId: second.id,
        startsOn: businessDayToDate(toBusinessDay("2026-03-02")),
      },
    });
    expect(handover.id).toBeTruthy();
  });

  it("lets one driver hold two different motorcycles at once", async () => {
    const first = await createMotorcycle({ number: 1 });
    const second = await createMotorcycle({ number: 2 });
    const driver = await createDriver();

    await db.assignment.create({
      data: {
        motorcycleId: first.id,
        driverId: driver.id,
        startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
      },
    });
    const both = await db.assignment.create({
      data: {
        motorcycleId: second.id,
        driverId: driver.id,
        startsOn: businessDayToDate(toBusinessDay("2026-01-05")),
      },
    });
    expect(both.id).toBeTruthy();
  });
});

describe("what lasts, dated", () => {
  const on = (date: string) => businessDayToDate(toBusinessDay(date));

  // Not `async`: Prisma's promise runs when awaited, so a refusal cannot
  // land before `expect(...).rejects` holds it while the constraint's name is
  // still being read back — an unhandled rejection on a loaded machine.
  function standDown(
    motorcycleId: string,
    fields: Partial<Prisma.MotorcycleStandDownUncheckedCreateInput> = {},
  ) {
    return db.motorcycleStandDown.create({
      data: { motorcycleId, startsOn: on("2026-09-07"), reason: "REPAIR", ...fields },
    });
  }

  function suspension(
    driverId: string,
    fields: Partial<Prisma.DriverSuspensionUncheckedCreateInput> = {},
  ) {
    return db.driverSuspension.create({
      data: { driverId, startsOn: on("2026-09-07"), ...fields },
    });
  }

  it("refuses a stand-down with an unknown reason, or one that ends before it starts", async () => {
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      standDown(motorcycle.id, { reason: "HOLIDAY" }),
      "motorcycle_stand_downs_reason_known",
    );
    await expectRefusedBy(
      standDown(motorcycle.id, { endsOn: on("2026-09-06") }),
      "motorcycle_stand_downs_period_is_coherent",
    );
  });

  it('refuses an "other" stand-down that does not say what, and a blank note', async () => {
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      standDown(motorcycle.id, { reason: "OTHER" }),
      "motorcycle_stand_downs_other_is_explained",
    );
    await expectRefusedBy(
      standDown(motorcycle.id, { notes: "   " }),
      "motorcycle_stand_downs_notes_not_blank",
    );
  });

  it("refuses a stand-down voided by nobody, or for no reason", async () => {
    const motorcycle = await createMotorcycle();
    const manager = await createManager();
    await expectRefusedBy(
      standDown(motorcycle.id, { voidedAt: new Date() }),
      "motorcycle_stand_downs_void_has_author",
    );
    await expectRefusedBy(
      standDown(motorcycle.id, { voidedAt: new Date(), voidedById: manager.id, voidReason: " " }),
      "motorcycle_stand_downs_void_is_explained",
    );
  });

  it("refuses two live stand-downs of one motorcycle over one day, even to the owner", async () => {
    const motorcycle = await createMotorcycle();
    const other = await createMotorcycle({ number: 2 });
    const manager = await createManager();
    await standDown(motorcycle.id, { endsOn: on("2026-09-11") });
    await expectRefusedBy(
      standDown(motorcycle.id, { startsOn: on("2026-09-11") }),
      "motorcycle_stand_downs_do_not_overlap",
    );
    await expect(
      asOwner(
        `INSERT INTO motorcycle_stand_downs (id, "motorcycleId", "startsOn", reason)
         VALUES (gen_random_uuid(), ${literal(motorcycle.id)}, DATE '2026-09-09', 'PAPERS')`,
      ),
    ).rejects.toThrow(/motorcycle_stand_downs_do_not_overlap/);
    // Another motorcycle's days, the next day, and a voided period are free.
    await standDown(other.id);
    await standDown(motorcycle.id, { startsOn: on("2026-09-12") });
    await standDown(motorcycle.id, {
      startsOn: on("2026-09-08"),
      endsOn: on("2026-09-08"),
      voidedAt: new Date(),
      voidedById: manager.id,
      voidReason: "declared by mistake",
    });
    expect(await db.motorcycleStandDown.count()).toBe(4);
  });

  it("refuses a suspension that ends before it starts, a blank note, a void with no author", async () => {
    const driver = await createDriver();
    await expectRefusedBy(
      suspension(driver.id, { endsOn: on("2026-09-06") }),
      "driver_suspensions_period_is_coherent",
    );
    await expectRefusedBy(
      suspension(driver.id, { notes: "" }),
      "driver_suspensions_notes_not_blank",
    );
    await expectRefusedBy(
      suspension(driver.id, { voidedAt: new Date() }),
      "driver_suspensions_void_has_author",
    );
    const manager = await createManager();
    await expectRefusedBy(
      suspension(driver.id, { voidedAt: new Date(), voidedById: manager.id }),
      "driver_suspensions_void_is_explained",
    );
  });

  it("refuses two live suspensions of one driver over one day, even to the owner", async () => {
    const driver = await createDriver();
    await suspension(driver.id);
    await expectRefusedBy(
      suspension(driver.id, { startsOn: on("2026-10-01") }),
      "driver_suspensions_do_not_overlap",
    );
    await expect(
      asOwner(
        `INSERT INTO driver_suspensions (id, "driverId", "startsOn", "endsOn")
         VALUES (gen_random_uuid(), ${literal(driver.id)}, DATE '2026-09-01', DATE '2026-09-07')`,
      ),
    ).rejects.toThrow(/driver_suspensions_do_not_overlap/);
    await suspension((await createDriver("Another")).id);
    expect(await db.driverSuspension.count()).toBe(2);
  });
});

describe("what follows an immobilisation", () => {
  const on = (date: string) => businessDayToDate(toBusinessDay(date));

  // Not `async`, like the stand-down's helper: Prisma's promise runs when
  // awaited, so a refusal is held by `expect(...).rejects` before it lands.
  function repairCost(fields: Partial<Prisma.ExpenseUncheckedCreateInput>) {
    return db.expense.create({
      data: {
        date: on("2026-09-08"),
        category: "REPAIR",
        amount: 1_000,
        account: "MAINTENANCE_FUND",
        description: "Clutch",
        clientMutationId: crypto.randomUUID(),
        ...fields,
      },
    });
  }

  it("refuses a cost naming an immobilisation unless it is a repair cost of that motorcycle", async () => {
    const motorcycle = await createMotorcycle();
    const other = await createMotorcycle({ number: 2 });
    const standDown = await db.motorcycleStandDown.create({
      data: { motorcycleId: motorcycle.id, startsOn: on("2026-09-07"), reason: "REPAIR" },
    });
    await expectRefusedBy(
      repairCost({ category: "FUEL", motorcycleId: motorcycle.id, standDownId: standDown.id }),
      "expenses_stand_down_is_a_repair_cost",
    );
    await expectRefusedBy(
      repairCost({ standDownId: standDown.id }),
      "expenses_stand_down_is_a_repair_cost",
    );
    await expectRefusedBy(
      repairCost({ motorcycleId: other.id, standDownId: standDown.id }),
      "expenses_standDownId_motorcycleId_fkey",
    );
  });

  it("refuses an expense that is neither paid from an account nor owed as a debt", async () => {
    await expectRefusedBy(
      db.expense.create({
        data: {
          date: on("2026-09-08"),
          category: "FUEL",
          amount: 4_000,
          account: null,
          description: "Fuel",
          clientMutationId: crypto.randomUUID(),
        },
      }),
      "expenses_paid_xor_owed",
    );
  });

  it("refuses an expense that is paid from an account and owed as a debt", async () => {
    const debt = await writtenDebt({ amount: 4_000, date: "2026-09-08" });
    await expectRefusedBy(
      db.expense.create({
        data: {
          date: on("2026-09-08"),
          category: "FUEL",
          amount: 4_000,
          account: "CASH",
          debtId: debt.id,
          description: "Fuel",
          clientMutationId: crypto.randomUUID(),
        },
      }),
      "expenses_paid_xor_owed",
    );
  });

  it("refuses a cost on credit whose supplier debt is not the same amount and day", async () => {
    const debt = await writtenDebt({ amount: 100_000, date: "2026-09-07" });
    await expect(
      db.expense.create({
        data: {
          date: on("2026-09-08"),
          category: "REPAIR",
          amount: 15_000,
          account: null,
          debtId: debt.id,
          description: "Clutch",
          supplier: "Garage",
          clientMutationId: crypto.randomUUID(),
        },
      }),
    ).rejects.toThrow(/live supplier debt of the same amount and day/);
  });

  it("refuses a line that names a cost on credit, posted after the cost was written", async () => {
    const debt = await writtenDebt({ amount: 15_000, date: "2026-09-08" });
    const cost = await db.expense.create({
      data: {
        date: on("2026-09-08"),
        category: "REPAIR",
        amount: 15_000,
        account: null,
        debtId: debt.id,
        description: "Clutch",
        supplier: "Garage",
        clientMutationId: crypto.randomUUID(),
      },
    });
    // The cost names no account, so no account is the wrong one: each is refused.
    for (const account of ["CASH", "MAINTENANCE_FUND"] as const) {
      await expect(
        db.ledgerEntry.create({
          data: {
            account,
            amount: -15_000,
            date: on("2026-09-08"),
            kind: "EXPENSE",
            expenseId: cost.id,
          },
        }),
      ).rejects.toThrow(/A cost on credit posts no line/);
    }
    expect(await db.ledgerEntry.count({ where: { expenseId: cost.id } })).toBe(0);
  });

  it("refuses a second task following the same immobilisation", async () => {
    const motorcycle = await createMotorcycle();
    const standDown = await db.motorcycleStandDown.create({
      data: { motorcycleId: motorcycle.id, startsOn: on("2026-09-07"), reason: "REPAIR" },
    });
    await db.task.create({ data: { title: "Repair", standDownId: standDown.id } });
    await expect(
      db.task.create({ data: { title: "Repair again", standDownId: standDown.id } }),
    ).rejects.toSatisfy((error) => isUniqueViolation(error, "standDownId"));
  });
});

describe("motorcycle parameters", () => {
  it("refuses terms whose maintenance share would swallow the whole target", async () => {
    const motorcycle = await createMotorcycle({ number: 9 });
    await expectRefusedBy(
      db.motorcycleTerms.create({
        data: {
          motorcycleId: motorcycle.id,
          startsOn: businessDayToDate(toBusinessDay("2026-09-01")),
          dailyTarget: TARGET,
          maintenanceShare: TARGET,
        },
      }),
      "motorcycle_terms_are_sane",
    );
    await expectRefusedBy(
      db.motorcycleTerms.create({
        data: {
          motorcycleId: motorcycle.id,
          startsOn: businessDayToDate(toBusinessDay("2026-09-02")),
          dailyTarget: 0,
          maintenanceShare: 0,
        },
      }),
      "motorcycle_terms_are_sane",
    );
  });

  it("refuses two sets of terms of one motorcycle from the same day", async () => {
    const motorcycle = await createMotorcycle({ number: 12 });
    const terms = {
      motorcycleId: motorcycle.id,
      startsOn: businessDayToDate(toBusinessDay("2026-09-01")),
      dailyTarget: TARGET,
      maintenanceShare: 0,
    };
    await db.motorcycleTerms.create({ data: terms });
    // A unique index answers with the columns it keys on; its name is held
    // to the catalogue so a dropped index cannot pass for this one.
    await refusedBy("motorcycle_terms_motorcycleId_startsOn_key");
    const error = await db.motorcycleTerms
      .create({ data: terms })
      .catch((caught: unknown) => caught);
    expect(isUniqueViolation(error, "startsOn")).toBe(true);
  });

  it("refuses a purchase price below zero", async () => {
    await expectRefusedBy(
      db.motorcycle.create({
        data: {
          number: 13,
          make: "Test",
          acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: -1,
        },
      }),
      "motorcycles_purchase_price_non_negative",
    );
  });

  it("refuses entering service before acquisition", async () => {
    await expectRefusedBy(
      db.motorcycle.create({
        data: {
          number: 10,
          make: "Test",
          acquiredOn: businessDayToDate(toBusinessDay("2026-02-01")),
          enteredServiceOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: 1000,
        },
      }),
      "motorcycles_lifecycle_is_coherent",
    );
  });

  // With no service date, the lifecycle check used to compare the exit date
  // against nothing at all: a motorcycle bought and never put into service
  // could leave the fleet on any day, its own purchase day included.
  it("refuses leaving the fleet before acquisition, with no service date to compare", async () => {
    await expectRefusedBy(
      db.motorcycle.create({
        data: {
          number: 11,
          make: "Test",
          acquiredOn: businessDayToDate(toBusinessDay("2026-02-01")),
          enteredServiceOn: null,
          leftServiceOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: 1000,
        },
      }),
      "motorcycles_lifecycle_is_coherent",
    );
  });
});

describe("facts live in tables, not in flags or blobs", () => {
  it("refuses a locale the application does not ship", async () => {
    await expectRefusedBy(
      db.user.create({
        data: {
          email: "de@test.local",
          name: "Unknown locale",
          passwordHash: FAKE_PASSWORD_HASH,
          locale: "de",
        },
      }),
      "users_locale_fkey",
    );
  });

  it("holds one operations row per fleet", async () => {
    await expect(
      db.operation.create({
        data: {
          fleetId: crypto.randomUUID(),
          timeZone: "UTC",
          currencyCode: OPERATION.currency.code,
          minorUnitExponent: 0,
          defaultDailyTarget: 100,
          defaultMaintenanceShare: 10,
          activityStartsOn: new Date("1970-01-01"),
        },
      }),
    ).rejects.toThrow(/row-level security policy for table "operations"/);
    await expect(
      db.operation.create({
        data: {
          fleetId: LEGACY_FLEET_ID,
          timeZone: "UTC",
          currencyCode: OPERATION.currency.code,
          minorUnitExponent: 0,
          defaultDailyTarget: 100,
          defaultMaintenanceShare: 10,
          activityStartsOn: new Date("1970-01-01"),
        },
      }),
    ).rejects.toSatisfy((error) => isUniqueViolation(error, "operations_pkey"));
    const otherFleetId = crypto.randomUUID();
    await asOwner(
      `INSERT INTO fleets (id, name, status)
       VALUES (${literal(otherFleetId)}, 'Other fleet', 'ACTIVE')`,
    );
    await expect(
      asOwner(
        `INSERT INTO operations (
           "fleetId", "timeZone", "currencyCode", "minorUnitExponent",
           "defaultDailyTarget", "defaultMaintenanceShare", "activityStartsOn"
         ) VALUES (
           ${literal(otherFleetId)}, 'UTC', ${literal(OPERATION.currency.code)}, 0,
           100, 10, DATE '1970-01-01'
         )`,
      ),
    ).resolves.toBeUndefined();
  });

  it("keeps the activity's first day on or before every fact, for the owner too", async () => {
    await db.logEntry.create({
      data: {
        day: businessDayToDate(toBusinessDay("2026-01-01")),
        kind: "GENERAL",
        text: "A note",
      },
    });
    // Read first: the owner's write starts at once, and must meet `expect`.
    const refusal = await refusedBy("operations_activity_starts_before_every_fact");
    await expect(
      db.operation.update({
        where: { fleetId: LEGACY_FLEET_ID },
        data: { activityStartsOn: new Date("2026-06-01") },
      }),
    ).rejects.toThrow(refusal);
    await expect(
      asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-01-02'`),
    ).rejects.toThrow(refusal);
    // On the day of the earliest fact, or before it, it stands.
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-01-01'`);
    await restoreSeededTerms();
  });

  it("refuses a fact before the first day on every table the first day is judged by", async () => {
    // What a fact is, as the function that bounds the first day reads it.
    const [definition] = await db.$queryRaw<{ body: string }[]>`
      SELECT pg_get_functiondef('earliest_recorded_fact'::regproc) AS body`;
    const facts = new Map<string, string[]>();
    for (const [, column, table] of definition!.body.matchAll(/min\("(\w+)"\) FROM "(\w+)"/g)) {
      facts.set(table!, [...(facts.get(table!) ?? []), column!]);
    }
    expect(facts.size).toBeGreaterThan(10);

    const guards = (await triggersOn([...facts.keys()])).filter(
      (trigger) => trigger.function === "refuse_fact_before_activity_start",
    );
    expect(
      Object.fromEntries(guards.map((guard) => [guard.table, guard.args])),
      "each table guards the days it holds facts on",
    ).toEqual(Object.fromEntries(facts));
    for (const guard of guards) {
      expect(guard.name, guard.table).toBe(`${guard.table}_dated_from_the_activity_start`);
      expect(guard.enabled, guard.name).toBe(true);
    }
  });

  it("refuses a fact before the first day, for the owner too", async () => {
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-03-01'`);
    const refusal = await refusedBy("log_entries_dated_from_the_activity_start");
    const note = (day: string) => ({
      data: { day: businessDayToDate(toBusinessDay(day)), kind: "GENERAL", text: "A note" },
    });
    await expect(db.logEntry.create(note("2026-02-28"))).rejects.toThrow(refusal);
    await expect(
      asOwner(`INSERT INTO log_entries (id, day, kind, text, "updatedAt")
               VALUES (gen_random_uuid(), DATE '2026-02-28', 'GENERAL', 'A note', now())`),
    ).rejects.toThrow(refusal);
    // On the first day, it stands.
    await db.logEntry.create(note("2026-03-01"));
    await restoreSeededTerms();
  });

  it("refuses a negative amount paid back before the books", async () => {
    await expectRefusedBy(
      db.motorcycle.create({
        data: {
          number: 8,
          make: "Test",
          acquiredOn: businessDayToDate(toBusinessDay("2026-01-01")),
          purchasePrice: 500_000,
          recoveredBeforeBooks: -1,
        },
      }),
      "motorcycles_recovered_before_books_not_negative",
    );
  });

  it("leaves the fleet's history free of the first day: a motorcycle, a driver, a ride", async () => {
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-03-01'`);
    const before = businessDayToDate(toBusinessDay("2025-06-01"));
    const driver = await db.driver.create({ data: { name: "Ada", joinedOn: before } });
    const motorcycle = await db.motorcycle.create({
      data: {
        number: 9,
        make: "Test",
        acquiredOn: before,
        enteredServiceOn: before,
        purchasePrice: 0,
      },
    });
    await db.assignment.create({
      data: { motorcycleId: motorcycle.id, driverId: driver.id, startsOn: before },
    });
    // And none of it holds the first day back.
    await asOwner(`UPDATE operations SET "activityStartsOn" = DATE '2026-04-01'`);
    await restoreSeededTerms();
  });

  it("refuses a weekday kind the week does not know", async () => {
    await expectRefusedBy(
      db.workingWeek.create({
        data: {
          startsOn: businessDayToDate(toBusinessDay("2026-10-05")),
          monday: "DUE",
          tuesday: "DUE",
          wednesday: "DUE",
          thursday: "DUE",
          friday: "DUE",
          saturday: "DRIVER",
          sunday: "HOLIDAY",
        },
      }),
      "working_weeks_sunday_known",
    );
  });

  it("refuses two weeks from the same day", async () => {
    const [seeded] = await db.workingWeek.findMany();
    await refusedBy("working_weeks_fleetId_startsOn_key");
    const error = await db.workingWeek
      .create({
        data: {
          startsOn: seeded!.startsOn,
          monday: "DUE",
          tuesday: "DUE",
          wednesday: "DUE",
          thursday: "DUE",
          friday: "DUE",
          saturday: "DUE",
          sunday: "REST",
        },
      })
      .catch((caught: unknown) => caught);
    expect(isUniqueViolation(error, "startsOn")).toBe(true);
  });

  it("does not keep a JSON settings blob", async () => {
    const [table] = await db.$queryRaw<{ found: string | null }[]>`
      SELECT to_regclass('public.settings')::text AS found
    `;
    expect(table?.found).toBeNull();
  });
});

describe("a motorcycle that has left the fleet", () => {
  it("refuses to be marked sold with no date", async () => {
    // Without one it satisfies every "was it operable that day" test for ever:
    // the target keeps growing and the coverage report keeps asking for an
    // entry no screen will take.
    const motorcycle = await createMotorcycle();
    await expectRefusedBy(
      db.motorcycle.update({ where: { id: motorcycle.id }, data: { status: "SOLD" } }),
      "motorcycles_sold_has_left_service",
    );
  });

  it("accepts sold with the day it went", async () => {
    const motorcycle = await createMotorcycle();
    await expect(
      db.motorcycle.update({
        where: { id: motorcycle.id },
        data: { status: "SOLD", leftServiceOn: businessDayToDate(toBusinessDay("2026-09-07")) },
      }),
    ).resolves.toBeTruthy();
  });
});
