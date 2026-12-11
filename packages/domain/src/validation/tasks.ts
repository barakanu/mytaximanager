import { z } from "zod";
import { TaskRecurrence } from "../tasks";
import { day, longText, shortText } from "./primitives";

/**
 * Something to be done for the fleet.
 *
 * The due day is `day`-shaped and nothing more: it is a plan, and the one day
 * in these schemas that may lie ahead of the fleet's calendar. A task that
 * comes round again needs a day to come round from — "every month" with no
 * date would never recur, and the person who typed it would wait for a task
 * that was never going to appear.
 */
export const taskInputSchema = z
  .object({
    title: shortText,
    notes: longText.nullish(),
    dueOn: day.nullish(),
    recurrence: z.enum(TaskRecurrence).default("NONE"),
    motorcycleId: z.uuid().nullish(),
    driverId: z.uuid().nullish(),
  })
  .refine((value) => value.recurrence === "NONE" || Boolean(value.dueOn), {
    message: "task.recurrenceNeedsDueOn",
    path: ["dueOn"],
  });

export type TaskInput = z.infer<typeof taskInputSchema>;

/** Correcting a task: the same fields, the task they change, and why. */
export const taskUpdateInputSchema = taskInputSchema.safeExtend({
  id: z.uuid(),
  reason: shortText,
});

export type TaskUpdateInput = z.infer<typeof taskUpdateInputSchema>;
