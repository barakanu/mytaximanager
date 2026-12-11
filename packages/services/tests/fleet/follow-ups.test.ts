import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay as day } from "@mtm/domain";
import { getDebt } from "../../src/documents/debt-balances";
import { createDebt } from "../../src/documents/debts";
import { upsertDriver } from "../../src/fleet/drivers";
import { upsertMotorcycle } from "../../src/fleet/motorcycles";
import { createTask, getTask } from "../../src/fleet/tasks";
import { taskCounts, tasksDue } from "../../src/fleet/tasks-due";
import { recordAdjustment } from "../../src/ledger/movements";
import type { Actor } from "../../src/shared/actor";
import { TODAY } from "../support/clock";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  mutationId,
  resetDatabase,
  trailOf,
} from "../support/helpers";

/**
 * What follows from a motorcycle or a driver leaving the fleet: the open tasks the form listed and the manager kept ticked are
 * closed with the leaving, the advances chosen are written off with it, and
 * whatever is left open stops being asked of anyone.
 */

let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
});

const motorcycleInput = (id: string, number: number, leftServiceOn: string | null) => ({
  id,
  number,
  make: "Test",
  model: null,
  plate: null,
  status: "ACTIVE" as const,
  acquiredOn: day("2026-01-01"),
  enteredServiceOn: day("2026-01-05"),
  leftServiceOn: leftServiceOn ? day(leftServiceOn) : null,
  purchasePrice: 500_000,
  dailyTarget: 6_000,
  maintenanceShare: 1_000,
  notes: null,
  reason: "written off after the crash",
});

const driverInput = (id: string, leftOn: string | null) => ({
  id,
  name: "Emmy Noether",
  phone: null,
  hasLicence: true,
  status: leftOn ? ("LEFT" as const) : ("ACTIVE" as const),
  joinedOn: day("2026-01-01"),
  leftOn: leftOn ? day(leftOn) : null,
  notes: null,
  reason: "went back home",
});

function task(title: string, about: { motorcycleId?: string; driverId?: string }, dueOn = TODAY) {
  return createTask({ title, ...about, dueOn, recurrence: "NONE" }, manager);
}

describe("a motorcycle leaving the fleet", () => {
  it("closes the tasks its form kept ticked, with the reason given, and no others", async () => {
    const motorcycle = await createMotorcycle({ number: 3 });
    const other = await createMotorcycle({ number: 4 });
    const service = await task("Service", { motorcycleId: motorcycle.id });
    const kept = await task("Sell the saddle", { motorcycleId: motorcycle.id });
    const elsewhere = await task("Chain", { motorcycleId: other.id });

    await upsertMotorcycle(
      {
        ...motorcycleInput(motorcycle.id, 3, "2026-09-26"),
        closeTaskIds: [service.id, elsewhere.id],
      },
      manager,
      TODAY,
    );

    expect(await getTask(service.id)).toMatchObject({
      status: "DONE",
      completedBy: { id: manager.id },
    });
    expect((await getTask(kept.id)).status).toBe("OPEN");
    // Named, but about another motorcycle: left as it is.
    expect((await getTask(elsewhere.id)).status).toBe("OPEN");
    const closing = (await trailOf("Task", service.id)).find((event) => event.action === "UPDATE");
    expect(closing?.reason).toBe("written off after the crash");
  });

  it("closes nothing on a correction that keeps it in the fleet", async () => {
    const motorcycle = await createMotorcycle({ number: 3 });
    const service = await task("Service", { motorcycleId: motorcycle.id });

    await upsertMotorcycle(
      { ...motorcycleInput(motorcycle.id, 3, null), closeTaskIds: [service.id] },
      manager,
      TODAY,
    );

    expect((await getTask(service.id)).status).toBe("OPEN");
  });

  it("does not bring a recurring task round again", async () => {
    const motorcycle = await createMotorcycle({ number: 3 });
    const monthly = await createTask(
      { title: "Oil", motorcycleId: motorcycle.id, dueOn: TODAY, recurrence: "MONTHLY" },
      manager,
    );

    await upsertMotorcycle(
      { ...motorcycleInput(motorcycle.id, 3, "2026-09-26"), closeTaskIds: [monthly.id] },
      manager,
      TODAY,
    );

    expect((await getTask(monthly.id)).nextId).toBeNull();
    expect(await db.task.count()).toBe(1);
  });
});

describe("the tasks that still ask something of the fleet", () => {
  it("leave out a motorcycle gone before the day and a driver who left", async () => {
    const gone = await createMotorcycle({ number: 1 });
    const leaving = await createMotorcycle({ number: 2 });
    const riding = await createMotorcycle({ number: 3 });
    await db.motorcycle.update({
      where: { id: gone.id },
      data: { leftServiceOn: new Date("2026-09-26T00:00:00.000Z") },
    });
    await db.motorcycle.update({
      where: { id: leaving.id },
      data: { leftServiceOn: new Date("2026-09-27T00:00:00.000Z") },
    });
    const left = await createDriver("Gone");
    const staying = await createDriver("Here");
    await db.driver.update({
      where: { id: left.id },
      data: { status: "LEFT", leftOn: new Date("2026-09-20T00:00:00.000Z") },
    });

    await task("Of the gone motorcycle", { motorcycleId: gone.id });
    await task("Of the gone driver", { driverId: left.id });
    await task("Of both, the driver gone", { motorcycleId: riding.id, driverId: left.id });
    const onLeavingDay = await task("On its last day", { motorcycleId: leaving.id });
    const asked = await task("Of the fleet", {});
    const withDriver = await task("A word with a driver", { driverId: staying.id });
    const late = await task("Late", { motorcycleId: riding.id }, day("2026-09-20"));

    const due = await tasksDue(TODAY);
    expect(due.today.map((one) => one.id).sort()).toEqual(
      [onLeavingDay.id, asked.id, withDriver.id].sort(),
    );
    expect(due.overdue.map((one) => one.id)).toEqual([late.id]);
    expect(await taskCounts(TODAY)).toEqual({ open: 4, overdue: 1, dueToday: 3 });
  });
});

describe("a driver leaving the fleet", () => {
  async function advanceOf(driverId: string, amount: number) {
    const { debt } = await createDebt(
      {
        type: "DRIVER_LOAN",
        driverId,
        initialAmount: amount,
        contractedOn: day("2026-09-07"),
        account: "CASH",
        clientMutationId: mutationId(),
      },
      manager,
    );
    return debt;
  }

  beforeEach(async () => {
    await recordAdjustment(
      {
        clientMutationId: mutationId(),
        date: day("2026-09-01"),
        account: "CASH",
        direction: "IN",
        amount: 100_000,
        reason: "float",
      },
      manager,
    );
  });

  it("writes off the advances chosen and closes the tasks kept ticked, with the leaving", async () => {
    const driver = await createDriver("Emmy Noether");
    const forgiven = await advanceOf(driver.id, 20_000);
    const kept = await advanceOf(driver.id, 5_000);
    const talk = await task("Collect the helmet", { driverId: driver.id });

    await upsertDriver(
      {
        ...driverInput(driver.id, "2026-09-26"),
        closeTaskIds: [talk.id],
        writeOffDebtIds: [forgiven.id],
      },
      manager,
      TODAY,
    );

    expect(await getDebt(forgiven.id)).toMatchObject({
      outstanding: 0,
      writtenOff: 20_000,
      writeOffReason: "went back home",
    });
    expect(await getDebt(kept.id)).toMatchObject({ outstanding: 5_000, writtenOffAt: null });
    expect((await getTask(talk.id)).status).toBe("DONE");
  });

  it("writes nothing when a write-off it carries is refused", async () => {
    const driver = await createDriver("Emmy Noether");
    const someoneElse = await createDriver("Curie");
    const notTheirs = await advanceOf(someoneElse.id, 5_000);

    await expect(
      upsertDriver(
        { ...driverInput(driver.id, "2026-09-26"), writeOffDebtIds: [notTheirs.id] },
        manager,
        TODAY,
      ),
    ).rejects.toMatchObject({ messageKey: "debt.writeOffAdvanceOnly" });

    expect((await db.driver.findUniqueOrThrow({ where: { id: driver.id } })).status).toBe("ACTIVE");
    expect((await getDebt(notTheirs.id)).writtenOffAt).toBeNull();
  });

  it("does nothing more on a correction that keeps them on the roster", async () => {
    const driver = await createDriver("Emmy Noether");
    const loan = await advanceOf(driver.id, 5_000);
    const talk = await task("Collect the helmet", { driverId: driver.id });

    await upsertDriver(
      { ...driverInput(driver.id, null), closeTaskIds: [talk.id], writeOffDebtIds: [loan.id] },
      manager,
      TODAY,
    );

    expect((await getDebt(loan.id)).writtenOffAt).toBeNull();
    expect((await getTask(talk.id)).status).toBe("OPEN");
  });
});
