import { describe, expect, it } from "vitest";
import { taskInputSchema, taskUpdateInputSchema } from "./tasks";
import { fieldMessageKeys } from "./primitives";
import { MUTATION } from "../test/ids";

describe("taskInputSchema", () => {
  it("needs a title and nothing else, recurring once only by default", () => {
    const parsed = taskInputSchema.safeParse({ title: "Brake repair" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.recurrence).toBe("NONE");
      expect(parsed.data.dueOn).toBeUndefined();
    }
  });

  it("accepts a due day ahead of the calendar: a plan, not a fact", () => {
    expect(
      taskInputSchema.safeParse({ title: "Monthly service", dueOn: "2099-01-31" }).success,
    ).toBe(true);
  });

  it("attaches to a motorcycle, a driver, both or neither", () => {
    expect(
      taskInputSchema.safeParse({
        title: "Talk to the driver of moto 3",
        motorcycleId: MUTATION,
        driverId: MUTATION,
      }).success,
    ).toBe(true);
    expect(taskInputSchema.safeParse({ title: "Buy a spare helmet" }).success).toBe(true);
  });

  it("refuses a recurring task with no day to recur from, on the day field", () => {
    const parsed = taskInputSchema.safeParse({ title: "Monthly service", recurrence: "MONTHLY" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldMessageKeys(parsed.error).dueOn).toBe("task.recurrenceNeedsDueOn");
    }
  });

  it("refuses a blank title and an unknown recurrence", () => {
    const blank = taskInputSchema.safeParse({ title: "   " });
    expect(blank.success).toBe(false);
    if (!blank.success) expect(fieldMessageKeys(blank.error).title).toBe("common.requiredField");
    expect(
      taskInputSchema.safeParse({ title: "x", recurrence: "DAILY", dueOn: "2026-09-25" }).success,
    ).toBe(false);
  });

  it("asks a correction for the task it changes and why", () => {
    expect(
      taskUpdateInputSchema.safeParse({ id: MUTATION, title: "Brake repair", reason: "typo" })
        .success,
    ).toBe(true);
    expect(taskUpdateInputSchema.safeParse({ id: MUTATION, title: "Brake repair" }).success).toBe(
      false,
    );
  });
});
