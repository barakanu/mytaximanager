import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import { closePeriod } from "../../src/ledger/closing";
import {
  asksForPasswordToRevert,
  revertChange,
  eventAsksForPasswordToRevert,
} from "../../src/audit/revert";
import { voidRevenue } from "../../src/documents/revenues";
import { updateExpenseDetails } from "../../src/documents/expense-details";
import { recordExpense } from "../../src/documents/expenses";
import { createDebt, updateDebtDetails } from "../../src/documents/debts";
import { recordMotorcycleSale } from "../../src/documents/sales";
import { recordAdjustment } from "../../src/ledger/movements";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { termsHistory } from "../../src/fleet/motorcycle-terms";
import { upsertDriver } from "../../src/fleet/drivers";
import { saveDriverPaper } from "../../src/fleet/driver-papers";
import { endAssignment } from "../../src/fleet/assignments";
import { createLogEntry, updateLogEntry } from "../../src/fleet/logbook";
import { restoreOperatingTerms, updateOperatingDefaults } from "../../src/shared/terms";
import {
  createDriver,
  createManager,
  createPartner,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  restoreSeededTerms,
  takings,
  trailOf,
  putRide,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";

/**
 * Reverting master data: the row written back through the checks its form
 * meets, and the revert recorded with the row it replaced.
 */

const DAY = toBusinessDay("2026-09-07");

let manager: Actor;
let managerId: string;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

describe("reverting master-data updates", () => {
  it("restores expense details from the UPDATE before snapshot", async () => {
    const { expense } = await recordExpense(
      {
        clientMutationId: mutationId(),
        date: DAY,
        category: "FUEL",
        amount: 2_000,
        account: "CASH",
        description: "Fuel",
      },
      manager,
    );
    await updateExpenseDetails(
      { id: expense.id, description: "Petrol", supplier: "Station", reason: "filled in at desk" },
      manager,
    );
    const history = await trailOf("Expense", expense.lineageId);
    const update = history.find((event) => event.action === "UPDATE")!;
    await revertChange(update.id, "supplier was wrong", manager);

    const live = await db.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(live.description).toBe("Fuel");
    expect(live.supplier).toBeNull();

    // Sent again — a double tap, a retry after a lost answer — and sent twice
    // at once, it finds the wording already back and writes nothing more.
    await revertChange(update.id, "supplier was wrong", manager);
    await Promise.all([
      revertChange(update.id, "supplier was wrong", manager),
      revertChange(update.id, "supplier was wrong", manager),
    ]);
    const actions = (await trailOf("Expense", expense.lineageId)).map((event) => event.action);
    expect(actions.filter((action) => action === "REVERT")).toHaveLength(1);
  });

  it("restores a motorcycle's terms from their UPDATE", async () => {
    const motorcycle = await createMotorcycle({ number: 4 });
    const terms = async (dailyTarget: number, reason: string) => {
      await upsertMotorcycle(
        {
          id: motorcycle.id,
          number: motorcycle.number,
          make: "Test",
          model: null,
          plate: null,
          status: "ACTIVE",
          acquiredOn: toBusinessDay("2026-01-01"),
          enteredServiceOn: toBusinessDay("2026-01-05"),
          leftServiceOn: null,
          purchasePrice: motorcycle.purchasePrice,
          dailyTarget,
          maintenanceShare: 1_000,
          notes: null,
          termsFrom: DAY,
          reason,
        },
        manager,
        TODAY,
      );
      return (await termsHistory(motorcycle.id))[0]!;
    };
    const { id } = await terms(7_000, "new route");
    // Terms from the same day again: a correction in place, on their own trail.
    await terms(7_500, "busier than thought");
    const update = (await trailOf("MotorcycleTerms", id)).find(
      (event) => event.action === "UPDATE",
    )!;
    await revertChange(update.id, "seven thousand it is", manager);

    const live = await db.motorcycleTerms.findUniqueOrThrow({ where: { id } });
    expect(live.dailyTarget).toBe(7_000);
  });

  it("refuses to revert a motorcycle back to active while a sale is live", async () => {
    const motorcycle = await createMotorcycle({ number: 6, purchasePrice: 500_000 });
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 6,
        make: "Test",
        model: null,
        plate: null,
        status: "SOLD",
        acquiredOn: toBusinessDay("2026-01-01"),
        enteredServiceOn: toBusinessDay("2026-01-05"),
        leftServiceOn: DAY,
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "sold",
      },
      manager,
      TODAY,
    );
    await recordMotorcycleSale(
      {
        clientMutationId: mutationId(),
        motorcycleId: motorcycle.id,
        date: DAY,
        amount: 300_000,
        account: "CASH",
        note: null,
      },
      manager,
    );
    const history = await trailOf("Motorcycle", motorcycle.id);
    const update = history.find((event) => event.action === "UPDATE")!;

    await expect(revertChange(update.id, "buyer backed out", manager)).rejects.toMatchObject({
      messageKey: "motorcycle.saleStillLive",
    });
    expect((await db.motorcycle.findUniqueOrThrow({ where: { id: motorcycle.id } })).status).toBe(
      "SOLD",
    );
  });

  it("restores a driver's paper from its UPDATE", async () => {
    const driver = await createDriver("Franklin");
    const { id } = await saveDriverPaper(
      {
        driverId: driver.id,
        kind: "LICENCE",
        expiresOn: toBusinessDay("2026-10-10"),
      },
      manager,
      TODAY,
    );
    await saveDriverPaper(
      {
        id,
        driverId: driver.id,
        kind: "LICENCE",
        expiresOn: toBusinessDay("2027-10-10"),
        reason: "renewed",
      },
      manager,
      TODAY,
    );
    const history = await trailOf("DriverPaper", id);
    const update = history.find((event) => event.action === "UPDATE")!;
    await revertChange(update.id, "not confirmed yet", manager);

    const live = await db.driverPaper.findUniqueOrThrow({ where: { id } });
    expect(live.expiresOn?.toISOString().slice(0, 10)).toBe("2026-10-10");
  });

  it("restores debt details from its UPDATE", async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 100_000,
        reason: "float",
      },
      manager,
    );
    const driver = await createDriver("Noether");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 15_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    await updateDebtDetails(
      {
        id: debt.id,
        dueOn: toBusinessDay("2026-09-20"),
        description: "September",
        reason: "set a due day",
      },
      manager,
    );
    const history = await trailOf("Debt", debt.lineageId);
    const update = history.find((event) => event.action === "UPDATE")!;
    await Promise.all([
      revertChange(update.id, "no due day yet", manager),
      revertChange(update.id, "no due day yet", manager),
    ]);

    const live = await db.debt.findUniqueOrThrow({ where: { id: debt.id } });
    expect(live.dueOn).toBeNull();
    expect(live.description).toBeNull();
    // Two at once are one: the second finds the details already back.
    const reverts = (await trailOf("Debt", debt.lineageId)).filter(
      (event) => event.action === "REVERT",
    );
    expect(reverts).toHaveLength(1);
    expect(reverts[0]!.before).toEqual({
      dueOn: "2026-09-20T00:00:00.000Z",
      description: "September",
    });
  });

  it("restores operating defaults from its UPDATE", async () => {
    const before = await db.operation.findFirstOrThrow();
    await updateOperatingDefaults(
      {
        defaultDailyTarget: 7_500,
        defaultMaintenanceShare: 1_200,
        reason: "seasonal target",
      },
      manager,
    );
    const history = await trailOf("Operation", before.fleetId);
    const update = history.find((event) => event.action === "UPDATE")!;
    await revertChange(update.id, "keep the old target", manager);

    const live = await db.operation.findUniqueOrThrow({ where: { fleetId: before.fleetId } });
    expect(live.defaultDailyTarget).toBe(before.defaultDailyTarget);
    expect(live.defaultMaintenanceShare).toBe(before.defaultMaintenanceShare);
  });
});

describe("reverting an assignment's end", () => {
  async function assignmentUpdate(assignmentId: string) {
    const history = await trailOf("Assignment", assignmentId);
    return history.find((event) => event.action === "UPDATE")!;
  }

  async function ride(
    motorcycleId: string,
    driverId: string,
    startsOn = toBusinessDay("2026-02-01"),
  ) {
    await putRide({ motorcycleId, driverId, startsOn }, manager, TODAY);
    return db.assignment.findFirstOrThrow({ where: { motorcycleId, driverId } });
  }

  it("restores an end corrected on a rider still on the roster", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const driver = await createDriver("Ampère");
    const assignment = await ride(motorcycle.id, driver.id);
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-03-01"), reason: "stopped riding" },
      manager,
      TODAY,
    );

    await revertChange((await assignmentUpdate(assignment.id)).id, "still rides", manager);

    const live = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(live.endsOn).toBeNull();
  });

  it("does not put a driver who has left back on the motorcycle", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const driver = await createDriver("Ampère");
    const assignment = await ride(motorcycle.id, driver.id);
    await upsertDriver(
      {
        id: driver.id,
        name: "Ampère",
        phone: null,
        hasLicence: false,
        status: "LEFT",
        joinedOn: toBusinessDay("2026-01-01"),
        leftOn: toBusinessDay("2026-03-01"),
        notes: null,
        reason: "moved away",
      },
      manager,
      TODAY,
    );

    await expect(
      revertChange((await assignmentUpdate(assignment.id)).id, "undo", manager),
    ).rejects.toMatchObject({ messageKey: "driver.cannotAssignLeft" });
    const live = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(live.endsOn).toEqual(businessDayToDate(toBusinessDay("2026-03-01")));
  });

  it("does not put a rider back on a motorcycle that has left the fleet", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const driver = await createDriver("Ampère");
    const assignment = await ride(motorcycle.id, driver.id);
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 7,
        make: "Test",
        model: null,
        plate: null,
        status: "SOLD",
        acquiredOn: toBusinessDay("2026-01-01"),
        enteredServiceOn: toBusinessDay("2026-01-05"),
        leftServiceOn: toBusinessDay("2026-03-01"),
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "sold",
      },
      manager,
      TODAY,
    );

    await expect(
      revertChange((await assignmentUpdate(assignment.id)).id, "undo", manager),
    ).rejects.toMatchObject({ messageKey: "validation.assignmentAfterExit" });
    const live = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(live.endsOn).toEqual(businessDayToDate(toBusinessDay("2026-03-01")));
  });

  it("answers an overlap with the next rider as an overlap", async () => {
    const motorcycle = await createMotorcycle({ number: 7 });
    const first = await createDriver("Ampère");
    const second = await createDriver("Volta");
    const assignment = await ride(motorcycle.id, first.id);
    await endAssignment(
      { id: assignment.id, endsOn: toBusinessDay("2026-03-01"), reason: "handed over" },
      manager,
      TODAY,
    );
    await ride(motorcycle.id, second.id, toBusinessDay("2026-03-02"));

    await expect(
      revertChange((await assignmentUpdate(assignment.id)).id, "undo", manager),
    ).rejects.toMatchObject({ messageKey: "driver.overlapError" });
  });
});

describe("reverting the operating terms", () => {
  // The operations row outlives the reset: the peg cleared here goes back.
  afterEach(restoreSeededTerms);

  it("puts back terms that converted nothing, from a snapshot older than the first day, which stays", async () => {
    const before = await db.operation.findFirstOrThrow();
    // Every Operation snapshot carries the zone, the currency and the peg — a
    // fleet that converts nothing has none of the last — and one written
    // before the first day was stored carries no first day.
    await restoreOperatingTerms({
      id: mutationId(),
      snapshot: {
        timeZone: before.timeZone,
        currencyCode: before.currencyCode,
        minorUnitExponent: before.minorUnitExponent,
        defaultDailyTarget: 9_000,
        defaultMaintenanceShare: 1_500,
        foreignCurrencyCode: null,
        foreignMinorUnitExponent: null,
        pegScaled: null,
      },
      reason: "back to the first terms",
      actor: manager,
      today: TODAY,
    });

    const live = await db.operation.findUniqueOrThrow({ where: { fleetId: before.fleetId } });
    expect(live).toMatchObject({
      defaultDailyTarget: 9_000,
      defaultMaintenanceShare: 1_500,
      foreignCurrencyCode: null,
      foreignMinorUnitExponent: null,
      pegScaled: null,
      activityStartsOn: before.activityStartsOn,
    });
    const revert = (await trailOf("Operation", before.fleetId)).find((e) => e.action === "REVERT")!;
    expect(revert.after).toMatchObject({ foreignCurrencyCode: null, pegScaled: null });
  });
});

describe("a restore that asks for the password again", () => {
  // The operations row outlives the reset: the defaults changed here go back.
  afterEach(restoreSeededTerms);

  it("is one of the operating terms, or of an advance's write-off, and no other", async () => {
    const before = await db.operation.findFirstOrThrow();
    await updateOperatingDefaults(
      { defaultDailyTarget: 7_500, defaultMaintenanceShare: 1_200, reason: "seasonal target" },
      manager,
    );
    const terms = (await trailOf("Operation", before.fleetId)).find((e) => e.action === "UPDATE")!;
    // The whole row is put back, the zone, the currency and the peg with it.
    expect(await eventAsksForPasswordToRevert(terms.id)).toBe(true);

    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: DAY,
        account: "CASH",
        direction: "IN",
        amount: 100_000,
        reason: "float",
      },
      manager,
    );
    const driver = await createDriver("Noether");
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId: driver.id,
        initialAmount: 15_000,
        contractedOn: DAY,
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    await updateDebtDetails(
      { id: debt.id, dueOn: toBusinessDay("2026-09-20"), description: null, reason: "due day" },
      manager,
    );
    const details = (await trailOf("Debt", debt.id)).find((e) => e.action === "UPDATE")!;
    expect(await eventAsksForPasswordToRevert(details.id)).toBe(false);

    expect(await eventAsksForPasswordToRevert("00000000-0000-4000-8000-000000000000")).toBe(false);
    expect(asksForPasswordToRevert({ entityType: "Debt", before: null })).toBe(false);
    expect(
      asksForPasswordToRevert({ entityType: "Motorcycle", before: { writtenOffAt: null } }),
    ).toBe(false);
  });
});

describe("revertChange refusals", () => {
  it("refuses a blank reason, a missing event, and a one-way action", async () => {
    const motorcycle = await createMotorcycle({ number: 5 });
    const revenue = await takings(manager, motorcycle.id, DAY);
    await voidRevenue(revenue.id, "typed twice", manager);
    const history = await trailOf("Revenue", revenue.lineageId ?? revenue.id);
    const voidEvent = history[0]!;

    await expect(revertChange(voidEvent.id, "   ", manager)).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
    await expect(
      revertChange("00000000-0000-7000-8000-000000000001", "go back", manager),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await closePeriod(DAY, manager);
    const closing = await db.auditEvent.findFirstOrThrow({
      where: { action: "PERIOD_CLOSED" },
      orderBy: { occurredAt: "desc" },
    });
    await expect(revertChange(closing.id, "reopen", manager)).rejects.toMatchObject({
      messageKey: "correction.notReversible",
    });
  });

  it("refuses to restore anything on an account, and leaves it as its holder set it", async () => {
    // A partner's opt-out of the digest is theirs: a manager holding the audit
    // row's id must not be able to subscribe them again.
    const partner = await createPartner("meitner@test.local");
    await db.user.update({
      where: { id: partner.id },
      data: { username: "meitner", weeklyDigest: false },
    });
    const optOut = await db.auditEvent.create({
      data: {
        actorId: partner.id,
        action: "UPDATE",
        entityType: "User",
        entityId: partner.id,
        before: { weeklyDigest: true },
        after: { weeklyDigest: false },
      },
    });

    await expect(revertChange(optOut.id, "subscribe again", manager)).rejects.toMatchObject({
      messageKey: "correction.notReversible",
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: partner.id } })).weeklyDigest).toBe(
      false,
    );
  });
});
describe("a master-data revert", () => {
  it("records what it replaced, so it can itself be reverted", async () => {
    const motorcycle = await createMotorcycle({ number: 4 });
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 4,
        make: "Honda",
        model: null,
        plate: null,
        status: "ACTIVE",
        acquiredOn: toBusinessDay("2026-01-01"),
        enteredServiceOn: toBusinessDay("2026-01-05"),
        leftServiceOn: null,
        purchasePrice: 500_000,
        dailyTarget: 6_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "read the frame",
      },
      manager,
      TODAY,
    );
    const [update] = await trailOf("Motorcycle", motorcycle.id);
    await revertChange(update!.id, "it was a Test", manager);
    expect((await db.motorcycle.findUniqueOrThrow({ where: { id: motorcycle.id } })).make).toBe(
      motorcycle.make,
    );

    const revert = (await trailOf("Motorcycle", motorcycle.id)).find(
      (event) => event.action === "REVERT",
    );
    expect(revert?.before).toMatchObject({ make: "Honda" });
    await revertChange(revert!.id, "a Honda after all", manager);

    expect((await db.motorcycle.findUniqueOrThrow({ where: { id: motorcycle.id } })).make).toBe(
      "Honda",
    );
    const actions = (await trailOf("Motorcycle", motorcycle.id)).map((event) => event.action);
    expect(actions).toEqual(["UPDATE", "REVERT", "REVERT"]);
  });

  it("takes the row before it reads it: two reverts at once each record what the other left", async () => {
    const created = await createLogEntry(
      { day: DAY, kind: "GENERAL", text: "first wording" },
      manager,
      DAY,
    );
    const reword = (text: string) =>
      updateLogEntry(
        { id: created.id, day: DAY, kind: "GENERAL", text, reason: "reworded" },
        manager,
        DAY,
      );
    await reword("second wording");
    await reword("third wording");
    const [, first, second] = await trailOf("LogEntry", created.id);

    await Promise.all([
      revertChange(first!.id, "back to the first wording", manager),
      revertChange(second!.id, "back to the second wording", manager),
    ]);

    const reverts = (await trailOf("LogEntry", created.id)).filter(
      (event) => event.action === "REVERT",
    );
    expect(reverts).toHaveLength(2);
    // Read before the row was taken, both would have found the third wording,
    // and the trail would say the second revert replaced a text nobody had left.
    const textOf = (snapshot: unknown) => (snapshot as { text: string }).text;
    expect(textOf(reverts[1]!.before)).toBe(textOf(reverts[0]!.after));
    const stored = await db.logEntry.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.text).toBe(textOf(reverts[1]!.after));
  });
});

describe("a revert that cannot be carried out", () => {
  const GONE = "00000000-0000-7000-8000-00000000abcd";

  /** An UPDATE on the trail, as a writer would have left it, for a row of `entityType`. */
  async function updateOf(
    entityType: string,
    entityId: string,
    before: Record<string, unknown>,
  ): Promise<string> {
    const event = await db.auditEvent.create({
      data: {
        actorId: managerId,
        action: "UPDATE",
        entityType,
        entityId,
        reason: "typed",
        lineageId: entityId,
        before: before as never,
        after: {},
      },
    });
    return event.id;
  }

  const motorcycleBefore = {
    number: 9,
    make: "Test",
    status: "ACTIVE",
    acquiredOn: "2026-01-01",
    enteredServiceOn: "2026-01-05",
    leftServiceOn: null,
    purchasePrice: 500_000,
    dailyTarget: 6_000,
    maintenanceShare: 1_000,
  };

  it.each([
    ["Motorcycle", motorcycleBefore, "motorcycle.one"],
    ["MotorcyclePaper", { kind: "INSURANCE", issuedOn: "2026-01-01" }, "paper.one"],
    ["DriverPaper", { kind: "LICENCE", issuedOn: "2026-01-01" }, "paper.one"],
    ["Driver", { status: "ACTIVE", joinedOn: "2026-01-01" }, "driver.one"],
    [
      "Task",
      { title: "Oil", recurrence: "NONE", status: "OPEN", dueOn: null, completedAt: null },
      "task.one",
    ],
    ["LogEntry", { day: "2026-09-01", kind: "NOTE", text: "rain" }, "logbook.one"],
    [
      "MotorcycleStandDown",
      { startsOn: "2026-09-01", endsOn: null, reason: "REPAIR", notes: null, voidedAt: null },
      "standDown.one",
    ],
    [
      "DriverSuspension",
      { startsOn: "2026-09-01", endsOn: null, voidedAt: null },
      "suspension.one",
    ],
    ["MotorcycleTerms", { dailyTarget: 6_000, maintenanceShare: 1_000 }, "motorcycleTerms.one"],
    [
      "WorkingWeek",
      {
        monday: "DUE",
        tuesday: "DUE",
        wednesday: "DUE",
        thursday: "DUE",
        friday: "DUE",
        saturday: "DRIVER",
        sunday: "REST",
      },
      "workingWeek.one",
    ],
  ])("names a %s that is not there", async (entityType, before, what) => {
    const eventId = await updateOf(entityType, GONE, before);
    await expect(revertChange(eventId, "put it back", manager)).rejects.toMatchObject({
      code: "NOT_FOUND",
      params: { what },
    });
  });

  it("names the motorcycle an assignment would be put back on, when it is not there", async () => {
    const eventId = await updateOf("Assignment", GONE, {
      motorcycleId: GONE,
      driverId: GONE,
      startsOn: "2026-09-01",
      endsOn: null,
    });
    await expect(revertChange(eventId, "put it back", manager)).rejects.toMatchObject({
      params: { what: "motorcycle.one" },
    });
  });

  it("names the driver, and then the assignment, that are not there", async () => {
    const motorcycle = await createMotorcycle();
    const driverGone = await updateOf("Assignment", GONE, {
      motorcycleId: motorcycle.id,
      driverId: GONE,
      startsOn: "2026-09-01",
      endsOn: null,
    });
    await expect(revertChange(driverGone, "put it back", manager)).rejects.toMatchObject({
      params: { what: "driver.one" },
    });

    const driver = await createDriver();
    const assignmentGone = await updateOf("Assignment", GONE, {
      motorcycleId: motorcycle.id,
      driverId: driver.id,
      startsOn: "2026-09-01",
      endsOn: null,
    });
    await expect(revertChange(assignmentGone, "put it back", manager)).rejects.toMatchObject({
      params: { what: "driver.assignment" },
    });
  });

  it.each([
    [
      "a day that is not one",
      { ...motorcycleBefore, acquiredOn: "someday" },
      "validation.dateFormat",
    ],
    [
      "an amount that is not one",
      { ...motorcycleBefore, number: "nine" },
      "validation.amountRequired",
    ],
    [
      "an identifier that is missing",
      { ...motorcycleBefore, status: null },
      "errors.INVALID_INPUT",
    ],
  ])("refuses a snapshot holding %s, by the field's key", async (_what, before, messageKey) => {
    const motorcycle = await createMotorcycle({ number: 9 });
    const eventId = await updateOf("Motorcycle", motorcycle.id, before);
    await expect(revertChange(eventId, "put it back", manager)).rejects.toMatchObject({
      messageKey,
    });
  });

  it("refuses a driver put back as having left, with no day they left", async () => {
    const driver = await createDriver();
    const eventId = await updateOf("Driver", driver.id, {
      status: "LEFT",
      joinedOn: "2026-01-01",
      leftOn: null,
    });
    await expect(revertChange(eventId, "put it back", manager)).rejects.toMatchObject({
      messageKey: "common.requiredField",
    });
  });

  it("refuses an entity the trail names but nothing restores", async () => {
    const eventId = await updateOf("PeriodClosing", GONE, { closedThrough: "2026-09-01" });
    await expect(revertChange(eventId, "put it back", manager)).rejects.toMatchObject({
      messageKey: "correction.notReversible",
    });
  });
});
