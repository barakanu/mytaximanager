"use server";

import { idInputSchema, taskInputSchema, taskUpdateInputSchema } from "@mtm/domain/validation";
import { completeTask, createTask, reopenTask, updateTask } from "@mtm/services";
import { isFormAnswer, managerForAction } from "@/lib/session";
import {
  type FormState,
  OK,
  afterCreate,
  failure,
  formRefusal,
  revalidateEverything,
} from "@/lib/form-action";
import { text } from "@/lib/form-fields";

/**
 * Server actions for the to-do list, all of them a manager's.
 *
 * Creating and correcting a task are forms with fields. Marking one done and
 * reopening it are one-tap forms — a hidden id and a button, posted before any
 * JavaScript has arrived if need be — whose success is the page re-rendered,
 * and whose refusal, a lapsed session included, is said beside the button.
 *
 * Every write refreshes the whole application: what is due today is read on
 * the day's screen and counted on the overview, not only listed here.
 */

/** The task's own fields, as the form names them. */
function taskFields(formData: FormData) {
  return {
    title: text(formData, "title"),
    notes: text(formData, "notes"),
    dueOn: text(formData, "dueOn"),
    recurrence: text(formData, "recurrence") ?? "NONE",
    motorcycleId: text(formData, "motorcycleId"),
    driverId: text(formData, "driverId"),
  };
}

export async function createTaskAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = taskInputSchema.safeParse(taskFields(formData));
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await createTask(parsed.data, user);
  } catch (error) {
    return failure(error, "task.create.failed");
  }
  revalidateEverything();
  return afterCreate("task");
}

export async function updateTaskAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = taskUpdateInputSchema.safeParse({
    ...taskFields(formData),
    id: text(formData, "id"),
    reason: text(formData, "reason"),
  });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await updateTask(parsed.data, user);
  } catch (error) {
    return failure(error, "task.update.failed");
  }
  revalidateEverything();
  return OK;
}

/** One tap: the task is done, and a recurring one comes round again. */
export async function completeTaskAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await completeTask(parsed.data.id, user, new Date());
  } catch (error) {
    return failure(error, "task.complete.failed");
  }
  revalidateEverything();
  return OK;
}

/** One tap: a task marked done by mistake goes back on the list. */
export async function reopenTaskAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await managerForAction();
  if (isFormAnswer(user)) return user;
  const parsed = idInputSchema.safeParse({ id: text(formData, "id") });
  if (!parsed.success) return formRefusal(parsed.error);

  try {
    await reopenTask(parsed.data.id, user);
  } catch (error) {
    return failure(error, "task.reopen.failed");
  }
  revalidateEverything();
  return OK;
}
