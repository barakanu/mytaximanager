import { beforeEach, describe, expect, it } from "vitest";
import { type BusinessDay, addDays, businessDayToDate, toBusinessDay } from "@mtm/domain";
import { revertChange } from "../../src/audit/revert";
import {
  completeTask,
  createTask,
  getTask,
  listTasks,
  reopenTask,
  taskHistory,
  updateTask,
} from "../../src/fleet/tasks";
import { taskCounts, tasksDue } from "../../src/fleet/tasks-due";
import {
  createDriver,
  createManager,
  createMotorcycle,
  db,
  resetDatabase,
} from "../support/helpers";
import type { Actor } from "../../src/shared/actor";
import { updateFleetSettings } from "../../src/shared/fleet-settings";

/**
 * The to-do list: what goes on it, in what order it is read, and what happens
 * to a recurring task once it is done.
 */

const TODAY = toBusinessDay("2026-09-25");
/** An instant on `day` wherever the fleet is: noon UTC is that day from UTC-11 to UTC+11. */
const noonOf = (day: BusinessDay) => new Date(`${day}T12:00:00.000Z`);
let managerId: string;
let manager: Actor;

beforeEach(async () => {
  await resetDatabase();
  manager = await createManager();
  managerId = manager.id;
});

const input = (overrides: Partial<Parameters<typeof createTask>[0]> = {}) => ({
  title: "Monthly service",
  notes: null,
  dueOn: null,
  recurrence: "NONE" as const,
  motorcycleId: null,
  driverId: null,
  ...overrides,
});

describe("putting a task on the list", () => {
  it("records who wrote it and leaves a CREATE in the trail", async () => {
    const motorcycle = await createMotorcycle();
    const driver = await createDriver();
    const task = await createTask(
      input({
        title: "Talk to the driver of moto 1",
        motorcycleId: motorcycle.id,
        driverId: driver.id,
        dueOn: toBusinessDay("2026-10-03"),
      }),
      manager,
    );

    expect(task).toMatchObject({
      title: "Talk to the driver of moto 1",
      status: "OPEN",
      recurrence: "NONE",
      dueOn: "2026-10-03",
      motorcycle: { id: motorcycle.id, number: 1 },
      driver: { id: driver.id, name: "Test driver" },
      createdBy: { id: managerId },
      completedAt: null,
      completedBy: null,
      previousId: null,
      nextId: null,
    });

    const events = await db.auditEvent.findMany({ where: { entityType: "Task" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "CREATE", entityId: task.id, actorId: managerId });
    expect(events[0]?.after).toMatchObject({ title: "Talk to the driver of moto 1" });
  });

  it("refuses a motorcycle or a driver that does not exist, by name", async () => {
    const missing = "01a00000-0000-7000-8000-000000000000";
    await expect(createTask(input({ motorcycleId: missing }), manager)).rejects.toMatchObject({
      messageKey: "errors.NOT_FOUND",
      params: { what: "motorcycle.one" },
    });
    await expect(createTask(input({ driverId: missing }), manager)).rejects.toMatchObject({
      messageKey: "errors.NOT_FOUND",
      params: { what: "driver.one" },
    });
    expect(await db.task.count()).toBe(0);
  });

  it("may be due on a day the fleet has not reached: a plan, not a fact", async () => {
    const task = await createTask(input({ dueOn: addDays(TODAY, 400) }), manager);
    expect(task.dueOn).toBe(addDays(TODAY, 400));
  });
});

describe("reading the list", () => {
  it("puts the latest first, then by due day, and the undated at the end", async () => {
    await createTask(input({ title: "undated" }), manager);
    await createTask(input({ title: "next week", dueOn: addDays(TODAY, 7) }), manager);
    await createTask(input({ title: "overdue", dueOn: addDays(TODAY, -3) }), manager);
    await createTask(input({ title: "today", dueOn: TODAY }), manager);

    const titles = (await listTasks({ status: "OPEN", limit: 50 })).map((task) => task.title);
    expect(titles).toEqual(["overdue", "today", "next week", "undated"]);
  });

  it("narrows to one motorcycle or one driver", async () => {
    const motorcycle = await createMotorcycle();
    const driver = await createDriver();
    await createTask(input({ title: "moto", motorcycleId: motorcycle.id }), manager);
    await createTask(input({ title: "driver", driverId: driver.id }), manager);
    await createTask(input({ title: "fleet" }), manager);

    expect(
      (await listTasks({ motorcycleId: motorcycle.id, limit: 50 })).map((t) => t.title),
    ).toEqual(["moto"]);
    expect((await listTasks({ driverId: driver.id, limit: 50 })).map((t) => t.title)).toEqual([
      "driver",
    ]);
    expect(await listTasks({ limit: 2 })).toHaveLength(2);
  });

  it("sorts what is due into late, today and soon, and counts the same", async () => {
    await createTask(input({ title: "late", dueOn: addDays(TODAY, -1) }), manager);
    await createTask(input({ title: "today", dueOn: TODAY }), manager);
    await createTask(input({ title: "soon", dueOn: addDays(TODAY, 7) }), manager);
    await createTask(input({ title: "later", dueOn: addDays(TODAY, 8) }), manager);
    await createTask(input({ title: "undated" }), manager);
    const done = await createTask(input({ title: "done", dueOn: addDays(TODAY, -5) }), manager);
    await completeTask(done.id, manager, noonOf(TODAY));

    const due = await tasksDue(TODAY);
    expect(due.overdue.map((t) => t.title)).toEqual(["late"]);
    expect(due.today.map((t) => t.title)).toEqual(["today"]);
    expect(due.soon.map((t) => t.title)).toEqual(["soon"]);

    expect(await taskCounts(TODAY)).toEqual({ open: 5, overdue: 1, dueToday: 1 });
  });

  it("calls soon what falls within the days the settings say", async () => {
    await createTask(input({ title: "in three days", dueOn: addDays(TODAY, 3) }), manager);
    await createTask(input({ title: "in six days", dueOn: addDays(TODAY, 6) }), manager);
    await updateFleetSettings({ taskSoonDays: 3, reason: "a shorter week" }, manager);

    expect((await tasksDue(TODAY)).soon.map((t) => t.title)).toEqual(["in three days"]);
  });
});

describe("marking a task done", () => {
  it("records when and by whom, without asking why", async () => {
    const task = await createTask(input({ dueOn: TODAY }), manager);
    const { task: done, next } = await completeTask(task.id, manager, noonOf(TODAY));

    expect(done.status).toBe("DONE");
    expect(done.completedAt).toBeInstanceOf(Date);
    expect(done.completedBy).toMatchObject({ id: managerId });
    expect(next).toBeNull();

    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Task", entityId: task.id, action: "UPDATE" },
    });
    expect(event.reason).toBeNull();
    expect(event.before).toMatchObject({ status: "OPEN" });
    expect(event.after).toMatchObject({ status: "DONE" });

    const { tasks, total } = await taskHistory(20);
    expect(total).toBe(1);
    expect(tasks[0]?.id).toBe(task.id);
  });

  it("puts the next occurrence of a recurring task on the list, held to the month's end", async () => {
    const motorcycle = await createMotorcycle();
    const task = await createTask(
      input({
        title: "Monthly service",
        notes: "Oil and chain",
        motorcycleId: motorcycle.id,
        dueOn: toBusinessDay("2026-01-31"),
        recurrence: "MONTHLY",
      }),
      manager,
    );

    const { task: done, next } = await completeTask(
      task.id,
      manager,
      noonOf(toBusinessDay("2026-02-10")),
    );
    expect(next).not.toBeNull();
    expect(next).toMatchObject({
      title: "Monthly service",
      notes: "Oil and chain",
      motorcycle: { id: motorcycle.id },
      dueOn: "2026-02-28",
      recurrence: "MONTHLY",
      status: "OPEN",
      previousId: task.id,
      createdBy: { id: managerId },
    });
    expect(done.nextId).toBe(next?.id);
    expect((await getTask(task.id)).nextId).toBe(next?.id);

    const created = await db.auditEvent.findMany({
      where: { entityType: "Task", action: "CREATE" },
    });
    expect(created.map((event) => event.entityId).sort()).toEqual([task.id, next?.id].sort());
  });

  it("does not bring a task done late straight back as overdue", async () => {
    const task = await createTask(
      input({ dueOn: toBusinessDay("2026-06-30"), recurrence: "MONTHLY" }),
      manager,
    );
    const { next } = await completeTask(task.id, manager, noonOf(toBusinessDay("2026-10-05")));
    expect(next?.dueOn).toBe("2026-10-30");
  });

  it("spawns one occurrence, however many times it is done and reopened", async () => {
    const task = await createTask(input({ dueOn: TODAY, recurrence: "WEEKLY" }), manager);
    const first = await completeTask(task.id, manager, noonOf(TODAY));
    const again = await completeTask(task.id, manager, noonOf(TODAY));
    expect(again.next?.id).toBe(first.next?.id);

    await reopenTask(task.id, manager);
    const third = await completeTask(task.id, manager, noonOf(TODAY));
    expect(third.next?.id).toBe(first.next?.id);
    expect(await db.task.count({ where: { previousId: task.id } })).toBe(1);
  });

  it("spawns nothing for a task that does not recur, or has no day to recur from", async () => {
    const once = await createTask(input({ dueOn: TODAY }), manager);
    expect((await completeTask(once.id, manager, noonOf(TODAY))).next).toBeNull();
    // Written around the schema on purpose: the form refuses this shape.
    const dateless = await db.task.create({
      data: { title: "Dateless", recurrence: "MONTHLY" },
    });
    expect((await completeTask(dateless.id, manager, noonOf(TODAY))).next).toBeNull();
  });

  it("names a task that does not exist", async () => {
    await expect(
      completeTask("01a00000-0000-7000-8000-000000000000", manager, noonOf(TODAY)),
    ).rejects.toMatchObject({ params: { what: "task.one" } });
  });
});

describe("reopening a task", () => {
  it("puts it back on the list and leaves the occurrence it spawned alone", async () => {
    const task = await createTask(input({ dueOn: TODAY, recurrence: "WEEKLY" }), manager);
    const { next } = await completeTask(task.id, manager, noonOf(TODAY));
    const reopened = await reopenTask(task.id, manager);

    expect(reopened).toMatchObject({ status: "OPEN", completedAt: null, completedBy: null });
    expect(reopened.nextId).toBe(next?.id);
    expect((await getTask(next!.id)).status).toBe("OPEN");

    const updates = await db.auditEvent.findMany({
      where: { entityType: "Task", entityId: task.id, action: "UPDATE" },
      orderBy: { occurredAt: "asc" },
    });
    expect(updates).toHaveLength(2);
    expect(updates[1]?.before).toMatchObject({ status: "DONE" });
    expect(updates[1]?.after).toMatchObject({ status: "OPEN", completedAt: null });
  });

  it("changes nothing on a task still open", async () => {
    const task = await createTask(input(), manager);
    await reopenTask(task.id, manager);
    expect(await db.auditEvent.count({ where: { entityType: "Task", action: "UPDATE" } })).toBe(0);
  });
});

describe("correcting a task", () => {
  it("asks why, and keeps the before and after", async () => {
    const driver = await createDriver();
    const task = await createTask(input({ title: "Brake repair" }), manager);
    const corrected = await updateTask(
      {
        ...input({ title: "Brake pads", driverId: driver.id, dueOn: TODAY }),
        id: task.id,
        reason: "  wrong part named  ",
      },
      manager,
    );
    expect(corrected).toMatchObject({
      title: "Brake pads",
      driver: { id: driver.id },
      dueOn: TODAY,
    });

    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Task", entityId: task.id, action: "UPDATE" },
    });
    expect(event.reason).toBe("wrong part named");
    expect(event.lineageId).toBe(task.id);
    expect(event.before).toMatchObject({ title: "Brake repair", driverId: null });
    expect(event.after).toMatchObject({ title: "Brake pads", driverId: driver.id });
  });

  it("refuses a correction with no reason, and one of a task that does not exist", async () => {
    const task = await createTask(input(), manager);
    await expect(
      updateTask({ ...input({ title: "x" }), id: task.id, reason: "  " }, manager),
    ).rejects.toMatchObject({ messageKey: "common.requiredField" });
    await expect(
      updateTask(
        { ...input(), id: "01a00000-0000-7000-8000-000000000000", reason: "why" },
        manager,
      ),
    ).rejects.toMatchObject({ params: { what: "task.one" } });
    expect((await getTask(task.id)).title).toBe("Monthly service");
  });

  it("can be taken back from the history, as a new write", async () => {
    const task = await createTask(input({ title: "Brake repair" }), manager);
    await updateTask(
      { ...input({ title: "Brake pads" }), id: task.id, reason: "wrong part" },
      manager,
    );
    const event = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Task", entityId: task.id, action: "UPDATE" },
    });

    await revertChange(event.id, "it was the repair after all", manager);

    expect((await getTask(task.id)).title).toBe("Brake repair");
    const revert = await db.auditEvent.findFirstOrThrow({
      where: { entityType: "Task", entityId: task.id, action: "REVERT" },
    });
    expect(revert.after).toMatchObject({ title: "Brake repair" });
  });
});

describe("what the database refuses", () => {
  it("a recurrence or a status outside the vocabulary", async () => {
    await expect(db.task.create({ data: { title: "x", recurrence: "DAILY" } })).rejects.toThrow(
      /tasks_recurrence_known/,
    );
    await expect(db.task.create({ data: { title: "x", status: "CANCELLED" } })).rejects.toThrow(
      /tasks_status_known/,
    );
  });

  it("a task done with no moment, or open with one", async () => {
    await expect(db.task.create({ data: { title: "x", status: "DONE" } })).rejects.toThrow(
      /tasks_done_iff_completed/,
    );
    await expect(
      db.task.create({ data: { title: "x", status: "OPEN", completedAt: new Date() } }),
    ).rejects.toThrow(/tasks_done_iff_completed/);
  });

  it("a blank title, and a task that follows itself", async () => {
    await expect(db.task.create({ data: { title: "   " } })).rejects.toThrow(
      /tasks_title_not_blank/,
    );
    const task = await db.task.create({ data: { title: "x", dueOn: businessDayToDate(TODAY) } });
    await expect(
      db.task.update({ where: { id: task.id }, data: { previousId: task.id } }),
    ).rejects.toThrow(/tasks_previous_is_another/);
  });

  it("a delete, from the application", async () => {
    const task = await db.task.create({ data: { title: "x" } });
    await expect(db.task.delete({ where: { id: task.id } })).rejects.toThrow(/permission denied/i);
  });
});
