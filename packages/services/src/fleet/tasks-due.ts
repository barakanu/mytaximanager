import { type Prisma, prisma } from "@mtm/database";
import { type BusinessDay, addDays, businessDayToDate, taskUrgency } from "@mtm/domain";
import { fleetSettings } from "../shared/fleet-settings";
import { TASK_SELECT, type TaskRecord, orderFor, toTaskView } from "./tasks";

/**
 * What the to-do list asks of the fleet on a day: what is late, due today or
 * due soon, and the counts the overview and the morning reminder show. Read
 * over the tasks that still ask something of anyone (`stillAsked`).
 */

/**
 * The open tasks that still ask something of the fleet on `day`: not those
 * of a motorcycle that has left it, nor of a driver who has — their tasks
 * wait on the list, out of the day's screen, the counts and the morning push.
 * Written with an explicit "no motorcycle" and "no driver" beside each rule,
 * so a task about neither is never lost to a NULL.
 */
function stillAsked(day: BusinessDay): Prisma.TaskWhereInput {
  return {
    status: "OPEN",
    AND: [
      {
        OR: [
          { motorcycleId: null },
          {
            motorcycle: {
              OR: [{ leftServiceOn: null }, { leftServiceOn: { gte: businessDayToDate(day) } }],
            },
          },
        ],
      },
      { OR: [{ driverId: null }, { driver: { status: { not: "LEFT" } } }] },
    ],
  };
}

export interface TasksDue {
  readonly overdue: TaskRecord[];
  readonly today: TaskRecord[];
  readonly soon: TaskRecord[];
}

/**
 * What is late, what is due today and what is due soon — within the days the
 * settings call soon (`FleetSettings.taskSoonDays`) — of the tasks that still
 * ask something of the fleet (`stillAsked`).
 */
export async function tasksDue(today: BusinessDay): Promise<TasksDue> {
  const { taskSoonDays } = await fleetSettings();
  const rows = await prisma.task.findMany({
    where: {
      ...stillAsked(today),
      dueOn: { not: null, lte: businessDayToDate(addDays(today, taskSoonDays)) },
    },
    orderBy: orderFor("OPEN"),
    select: TASK_SELECT,
  });
  const due: TasksDue = { overdue: [], today: [], soon: [] };
  for (const row of rows) {
    const task = toTaskView(row);
    switch (taskUrgency(task.dueOn, today, taskSoonDays)) {
      case "OVERDUE":
        due.overdue.push(task);
        break;
      case "TODAY":
        due.today.push(task);
        break;
      default:
        due.soon.push(task);
    }
  }
  return due;
}

export interface TaskCounts {
  readonly open: number;
  readonly overdue: number;
  readonly dueToday: number;
}

/**
 * The three figures the overview and the morning reminder show, of the tasks
 * that still ask something of the fleet (`stillAsked`).
 */
export async function taskCounts(today: BusinessDay): Promise<TaskCounts> {
  const day = businessDayToDate(today);
  const asked = stillAsked(today);
  const [open, overdue, dueToday] = await Promise.all([
    prisma.task.count({ where: asked }),
    prisma.task.count({ where: { ...asked, dueOn: { lt: day } } }),
    prisma.task.count({ where: { ...asked, dueOn: day } }),
  ]);
  return { open, overdue, dueToday };
}
