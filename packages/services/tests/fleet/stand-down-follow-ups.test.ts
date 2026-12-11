import { beforeEach, describe, expect, it } from "vitest";
import { addDays, toBusinessDay } from "@mtm/domain";
import { dayStatus } from "../../src/documents/day-status";
import { recordExpense, voidExpense } from "../../src/documents/expenses";
import { getMotorcycle, upsertMotorcycle } from "../../src/fleet/motorcycles";
import { fleetPaperAlerts, savePaper } from "../../src/fleet/papers";
import { payableStandDowns, standDownsOf } from "../../src/fleet/stand-down-records";
import { declareStandDown, returnToService, voidStandDown } from "../../src/fleet/stand-downs";
import type { Actor } from "../../src/shared/actor";
import { updateFleetSettings } from "../../src/shared/fleet-settings";
import { TODAY } from "../support/clock";
import {
  createManager,
  createMotorcycle,
  createRider,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";

/**
 * What a declaration proposes and the manager kept: the task opened with an immobilisation, the return to service that
 * ends it and marks that task done, the repair costs that name it, and the
 * papers alert that stops once the motorcycle is off the road.
 */

const day = toBusinessDay;
const TUESDAY = day("2026-09-08");
const FRIDAY = day("2026-09-11");

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

async function ridden(number = 1) {
  const motorcycle = await createMotorcycle({ number });
  await createRider(motorcycle.id, `Rider ${number}`);
  return motorcycle;
}

async function atTheGarage(number = 1) {
  const motorcycle = await ridden(number);
  const { id } = await declareStandDown(
    {
      motorcycleId: motorcycle.id,
      startsOn: TUESDAY,
      reason: "REPAIR",
      taskTitle: `Réparer la moto ${number}`,
    },
    manager,
    TODAY,
  );
  return { motorcycle, id };
}

function repair(motorcycleId: string, standDownId: string | null, amount = 15_000) {
  return {
    clientMutationId: mutationId(),
    date: FRIDAY,
    category: "REPAIR" as const,
    amount,
    account: "MAINTENANCE_FUND" as const,
    motorcycleId,
    description: "Clutch",
    supplier: null,
    standDownId,
  };
}

describe("the task an immobilisation opens", () => {
  it("is opened with it, for its motorcycle, linked to it, in the same transaction", async () => {
    const { motorcycle, id } = await atTheGarage();
    const task = await db.task.findUniqueOrThrow({ where: { standDownId: id } });
    expect(task).toMatchObject({
      title: "Réparer la moto 1",
      motorcycleId: motorcycle.id,
      status: "OPEN",
      automatic: false,
      createdById: manager.id,
    });
    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored?.task).toEqual({ id: task.id, title: "Réparer la moto 1", done: false });
    expect((await trailOf("Task", task.id)).map((event) => event.action)).toEqual(["CREATE"]);
  });

  it("is not opened when the box was unticked, nor when the declaration is refused", async () => {
    const motorcycle = await ridden();
    await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, endsOn: FRIDAY, reason: "PAPERS" },
      manager,
      TODAY,
    );
    await expect(
      declareStandDown(
        { motorcycleId: motorcycle.id, startsOn: FRIDAY, reason: "REPAIR", taskTitle: "Repair" },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "standDown.overlap" });
    expect(await db.task.count()).toBe(0);
  });
});

describe("returning a motorcycle to service", () => {
  it("ends the immobilisation the day before it rode, and marks its task done with it", async () => {
    const { motorcycle, id } = await atTheGarage();
    const answer = await returnToService(
      { id, backOn: FRIDAY, completeTask: true },
      manager,
      TODAY,
    );
    expect(answer).toEqual({ voided: false, taskDone: true });

    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({ endsOn: addDays(FRIDAY, -1), task: { done: true } });
    const [row] = await dayStatus(FRIDAY);
    expect(row?.expectation.kind).toBe("DUE");
    const [, ended] = await trailOf("MotorcycleStandDown", id);
    expect(ended).toMatchObject({ action: "UPDATE", reason: null });
  });

  it("leaves the task open when the manager unticked it", async () => {
    const { id } = await atTheGarage();
    expect(
      await returnToService({ id, backOn: FRIDAY, completeTask: false }, manager, TODAY),
    ).toEqual({ voided: false, taskDone: false });
    expect(await db.task.findUniqueOrThrow({ where: { standDownId: id } })).toMatchObject({
      status: "OPEN",
    });
  });

  it("voids an immobilisation that never began, with the application's reason", async () => {
    const { motorcycle, id } = await atTheGarage();
    expect(
      await returnToService({ id, backOn: TUESDAY, completeTask: true }, manager, TODAY),
    ).toEqual({ voided: true, taskDone: true });
    const [stored] = await standDownsOf(motorcycle.id);
    expect(stored).toMatchObject({
      voidedAt: expect.any(Date),
      voidReason: "system:rodeOnItsFirstDay",
    });
    const [row] = await dayStatus(TUESDAY);
    expect(row?.expectation.kind).toBe("DUE");
  });

  it("refuses a day before it began, a day to come, and one already voided", async () => {
    const { id } = await atTheGarage();
    await expect(
      returnToService({ id, backOn: addDays(TUESDAY, -1), completeTask: true }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "standDown.backBeforeStart" });
    await expect(
      returnToService({ id, backOn: addDays(TODAY, 1), completeTask: true }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "validation.futureDate" });
    await voidStandDown({ id, reason: "declared by mistake" }, manager);
    await expect(
      returnToService({ id, backOn: FRIDAY, completeTask: true }, manager, TODAY),
    ).rejects.toMatchObject({ messageKey: "standDown.voided" });
    expect(await db.task.findUniqueOrThrow({ where: { standDownId: id } })).toMatchObject({
      status: "DONE",
      completedById: manager.id,
    });
  });
});

describe("voiding an immobilisation", () => {
  it("marks its open follow-up done, with the void's reason, and leaves the bill", async () => {
    const { motorcycle, id } = await atTheGarage();
    const recorded = await recordExpense(repair(motorcycle.id, id, 15_000), manager);

    expect(await voidStandDown({ id, reason: "declared by mistake" }, manager)).toEqual({
      taskClosed: true,
    });

    const task = await db.task.findUniqueOrThrow({ where: { standDownId: id } });
    expect(task).toMatchObject({ status: "DONE", completedById: manager.id });
    const [, closed] = await trailOf("Task", task.id);
    expect(closed).toMatchObject({ action: "UPDATE", reason: "declared by mistake" });
    expect(
      await db.expense.findUniqueOrThrow({ where: { id: recorded.expense.id } }),
    ).toMatchObject({
      voidedAt: null,
      standDownId: id,
    });
    expect((await standDownsOf(motorcycle.id))[0]?.spent).toBe(15_000);
  });

  it("does not rewrite a task already done, and voids one that opened none", async () => {
    const { id } = await atTheGarage();
    await returnToService({ id, backOn: FRIDAY, completeTask: true }, manager, TODAY);
    const done = await db.task.findUniqueOrThrow({ where: { standDownId: id } });

    expect(await voidStandDown({ id, reason: "declared by mistake" }, manager)).toEqual({
      taskClosed: false,
    });
    expect(await db.task.findUniqueOrThrow({ where: { id: done.id } })).toMatchObject({
      completedAt: done.completedAt,
      completedById: done.completedById,
    });

    const motorcycle = await ridden(4);
    const papers = await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TUESDAY, reason: "PAPERS" },
      manager,
      TODAY,
    );
    expect(await voidStandDown({ id: papers.id, reason: "not this motorcycle" }, manager)).toEqual({
      taskClosed: false,
    });
    expect(await db.task.count({ where: { standDownId: papers.id } })).toBe(0);
  });
});

describe("what an immobilisation cost", () => {
  it("adds up the live repair costs that name it", async () => {
    const { motorcycle, id } = await atTheGarage();
    await recordExpense(repair(motorcycle.id, id, 15_000), manager);
    const voided = await recordExpense(repair(motorcycle.id, id, 99_000), manager);
    await voidExpense(voided.expense.id, "typed twice", manager);
    await recordExpense(repair(motorcycle.id, null, 5_000), manager);

    expect((await standDownsOf(motorcycle.id))[0]?.spent).toBe(15_000);
    expect((await getMotorcycle(motorcycle.id, TODAY)).standDowns[0]?.spent).toBe(15_000);
  });

  it("refuses a cost naming another motorcycle's immobilisation, or a voided one", async () => {
    const { id } = await atTheGarage(1);
    const other = await ridden(2);
    await expect(recordExpense(repair(other.id, id), manager)).rejects.toMatchObject({
      messageKey: "expense.standDownOfAnother",
    });
    const second = await atTheGarage(3);
    await voidStandDown({ id: second.id, reason: "wrong motorcycle" }, manager);
    await expect(
      recordExpense(repair(second.motorcycle.id, second.id), manager),
    ).rejects.toMatchObject({ messageKey: "standDown.voided" });
    expect(await db.expense.count()).toBe(0);
  });

  it("offers the running ones and those ended within the days the settings say", async () => {
    const { motorcycle, id } = await atTheGarage();
    expect((await payableStandDowns(TODAY)).map((row) => row.id)).toEqual([id]);
    await returnToService({ id, backOn: FRIDAY, completeTask: false }, manager, TODAY);
    expect(await payableStandDowns(TODAY)).toEqual([
      {
        id,
        motorcycleId: motorcycle.id,
        reason: "REPAIR",
        startsOn: TUESDAY,
        endsOn: addDays(FRIDAY, -1),
      },
    ]);
    // Its last day was Thursday: thirty days on it is still offered, a day more it is not.
    const lastDay = addDays(FRIDAY, -1);
    expect(await payableStandDowns(addDays(lastDay, 30))).toHaveLength(1);
    expect(await payableStandDowns(addDays(lastDay, 31))).toEqual([]);

    await updateFleetSettings({ repairBillDays: 45, reason: "the garage bills late" }, manager);
    expect(await payableStandDowns(addDays(lastDay, 45))).toHaveLength(1);
    expect(await payableStandDowns(addDays(lastDay, 46))).toEqual([]);

    // None at all: only an immobilisation still running, or ended today.
    await updateFleetSettings({ repairBillDays: 0, reason: "bills on the day" }, manager);
    expect(await payableStandDowns(lastDay)).toHaveLength(1);
    expect(await payableStandDowns(FRIDAY)).toEqual([]);
  });
});

describe("the papers alert", () => {
  it("stops naming a motorcycle once it is declared off the road", async () => {
    const motorcycle = await ridden();
    await savePaper(
      {
        motorcycleId: motorcycle.id,
        kind: "INSURANCE",
        label: null,
        issuedOn: null,
        expiresOn: addDays(TODAY, -3),
        reference: null,
        notes: null,
      },
      manager,
      TODAY,
    );
    expect((await fleetPaperAlerts(TODAY)).map((alert) => alert.status)).toEqual(["EXPIRED"]);
    await declareStandDown(
      { motorcycleId: motorcycle.id, startsOn: TODAY, reason: "PAPERS" },
      manager,
      TODAY,
    );
    expect(await fleetPaperAlerts(TODAY)).toEqual([]);
  });
});

describe("a motorcycle's terms corrected from a day", () => {
  it("apply from the day the form names, and the days before keep theirs", async () => {
    const motorcycle = await ridden(7);
    await upsertMotorcycle(
      {
        id: motorcycle.id,
        number: 7,
        make: "Test",
        model: null,
        plate: null,
        status: "ACTIVE",
        acquiredOn: day("2026-01-01"),
        enteredServiceOn: day("2026-01-05"),
        leftServiceOn: null,
        purchasePrice: 500_000,
        dailyTarget: 7_000,
        maintenanceShare: 1_000,
        notes: null,
        reason: "a quieter route since the first",
        termsFrom: day("2026-09-01"),
      },
      manager,
      TODAY,
    );
    const { terms } = await getMotorcycle(motorcycle.id, TODAY);
    expect(terms.map((row) => [row.startsOn, row.dailyTarget])).toEqual([
      [day("2026-09-01"), 7_000],
      [day("2000-01-01"), 6_000],
    ]);
  });
});
