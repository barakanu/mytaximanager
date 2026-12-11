/**
 * The fleet's to-do list, as far as pure rules reach it: when a recurring task
 * comes round again, and how urgent an open one is.
 *
 * A task is not a money document and not a dated fact. Its due date is a plan,
 * so — unlike every other day this domain handles — it may lie ahead of the
 * fleet's calendar, and nothing here refuses one that does.
 */

import { addDays, addMonths } from "./calendar/arithmetic";
import type { BusinessDay } from "./calendar/business-day";

/**
 * How often a task comes round. Held as text under a CHECK on the `tasks`
 * table (see `enums.ts`).
 */
export const TaskRecurrence = {
  NONE: "NONE",
  WEEKLY: "WEEKLY",
  MONTHLY: "MONTHLY",
  QUARTERLY: "QUARTERLY",
  YEARLY: "YEARLY",
} as const;
export type TaskRecurrence = (typeof TaskRecurrence)[keyof typeof TaskRecurrence];

export const TaskStatus = {
  OPEN: "OPEN",
  DONE: "DONE",
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];

/**
 * When a recurring task falls due next, counted from the day it was due.
 *
 * From the day it was due, not the day it was done: a monthly service due on
 * the 30th stays on the 30th whether it was done on the 28th or the 3rd.
 * `NONE` has no next: the caller asks the recurrence before asking this.
 */
function nextDueOn(dueOn: BusinessDay, recurrence: TaskRecurrence): BusinessDay {
  switch (recurrence) {
    case "WEEKLY":
      return addDays(dueOn, 7);
    case "MONTHLY":
      return addMonths(dueOn, 1);
    case "QUARTERLY":
      return addMonths(dueOn, 3);
    case "YEARLY":
      return addMonths(dueOn, 12);
    case "NONE":
      throw new RangeError("A task that does not recur has no next occurrence");
  }
}

/**
 * The first occurrence after `today`, for a task done late.
 *
 * A monthly task due in June and done in October would otherwise come round
 * again in July — already three months late the moment it is created. Each
 * step counts from the previous due day, so a month-end task keeps to the
 * month's end (and, once clamped, to that clamped day: the 31st becomes the
 * 28th and stays the 28th; the simplification is accepted).
 */
export function nextDueOnAfter(
  dueOn: BusinessDay,
  recurrence: TaskRecurrence,
  today: BusinessDay,
): BusinessDay {
  let next = nextDueOn(dueOn, recurrence);
  while (next <= today) next = nextDueOn(next, recurrence);
  return next;
}

/**
 * How pressing an open task is on a given day.
 *
 * `OVERDUE` is past its day, `TODAY` is due this very day, `SOON` within the
 * next `soonDays` (`FleetSettings.taskSoonDays`, a week unless a manager says
 * otherwise), `LATER` beyond them, `UNDATED` has no day at all — it is done
 * when it is done. A task already done has no urgency; the caller does not ask.
 */
type TaskUrgency = "OVERDUE" | "TODAY" | "SOON" | "LATER" | "UNDATED";

export function taskUrgency(
  dueOn: BusinessDay | null,
  today: BusinessDay,
  soonDays: number,
): TaskUrgency {
  if (dueOn === null) return "UNDATED";
  if (dueOn < today) return "OVERDUE";
  if (dueOn === today) return "TODAY";
  if (dueOn <= addDays(today, soonDays)) return "SOON";
  return "LATER";
}

/**
 * The to-do list's sections, in the order they need reading: what is late,
 * what is due today, what is coming, what has no day. "Soon" is a shade of
 * "later" there — the list does not split the week ahead from the rest.
 */
export const TASK_SECTIONS = ["OVERDUE", "TODAY", "LATER", "UNDATED"] as const;
export type TaskSection = (typeof TASK_SECTIONS)[number];

/**
 * The section an open task is listed under on a given day: its urgency with
 * no window for "soon", which the list folds into "later".
 */
function taskSection(dueOn: BusinessDay | null, today: BusinessDay): TaskSection {
  const urgency = taskUrgency(dueOn, today, 0);
  return urgency === "SOON" ? "LATER" : urgency;
}

/** Open tasks sorted into the list's sections, each keeping the order it came in. */
export function tasksBySection<T extends { readonly dueOn: BusinessDay | null }>(
  tasks: readonly T[],
  today: BusinessDay,
): Record<TaskSection, T[]> {
  const sections: Record<TaskSection, T[]> = { OVERDUE: [], TODAY: [], LATER: [], UNDATED: [] };
  for (const task of tasks) sections[taskSection(task.dueOn, today)].push(task);
  return sections;
}
