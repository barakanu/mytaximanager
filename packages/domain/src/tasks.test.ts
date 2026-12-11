import { describe, expect, it } from "vitest";
import { type BusinessDay, toBusinessDay } from "./calendar/business-day";
import { type TaskRecurrence, nextDueOnAfter, tasksBySection, taskUrgency } from "./tasks";

/** The next occurrence of a task done on its day. */
const nextDueOn = (dueOn: BusinessDay, recurrence: TaskRecurrence) =>
  nextDueOnAfter(dueOn, recurrence, dueOn);

describe("when a recurring task comes round again", () => {
  it("a week later, for a weekly one", () => {
    expect(nextDueOn(toBusinessDay("2026-09-25"), "WEEKLY")).toBe("2026-10-02");
    expect(nextDueOn(toBusinessDay("2026-12-28"), "WEEKLY")).toBe("2027-01-04");
  });

  it("the same day next month, for a monthly one", () => {
    expect(nextDueOn(toBusinessDay("2026-09-15"), "MONTHLY")).toBe("2026-10-15");
    expect(nextDueOn(toBusinessDay("2026-12-15"), "MONTHLY")).toBe("2027-01-15");
  });

  it("holds a month-end task at the end of the shorter month", () => {
    expect(nextDueOn(toBusinessDay("2026-01-31"), "MONTHLY")).toBe("2026-02-28");
    expect(nextDueOn(toBusinessDay("2028-01-31"), "MONTHLY")).toBe("2028-02-29");
    expect(nextDueOn(toBusinessDay("2026-10-31"), "MONTHLY")).toBe("2026-11-30");
    // Not clamped when the next month is long enough.
    expect(nextDueOn(toBusinessDay("2026-11-30"), "MONTHLY")).toBe("2026-12-30");
  });

  it("three months on, for a quarterly one", () => {
    expect(nextDueOn(toBusinessDay("2026-03-31"), "QUARTERLY")).toBe("2026-06-30");
    expect(nextDueOn(toBusinessDay("2026-11-10"), "QUARTERLY")).toBe("2027-02-10");
  });

  it("a year on, for a yearly one — the 29th of February becoming the 28th", () => {
    expect(nextDueOn(toBusinessDay("2028-02-29"), "YEARLY")).toBe("2029-02-28");
    expect(nextDueOn(toBusinessDay("2026-07-04"), "YEARLY")).toBe("2027-07-04");
  });

  it("has no answer for a task that does not recur", () => {
    expect(() => nextDueOn(toBusinessDay("2026-09-25"), "NONE")).toThrow(RangeError);
  });
});

describe("the next occurrence of a task done late", () => {
  it("is the first one after today, never one already overdue", () => {
    expect(
      nextDueOnAfter(toBusinessDay("2026-06-30"), "MONTHLY", toBusinessDay("2026-10-05")),
    ).toBe("2026-10-30");
    expect(nextDueOnAfter(toBusinessDay("2026-09-01"), "WEEKLY", toBusinessDay("2026-09-25"))).toBe(
      "2026-09-29",
    );
  });

  it("is simply the next one when the task was done in time", () => {
    expect(
      nextDueOnAfter(toBusinessDay("2026-09-30"), "MONTHLY", toBusinessDay("2026-09-25")),
    ).toBe("2026-10-30");
    expect(
      nextDueOnAfter(toBusinessDay("2026-09-25"), "MONTHLY", toBusinessDay("2026-09-25")),
    ).toBe("2026-10-25");
  });

  it("does not stop on an occurrence due today", () => {
    expect(nextDueOnAfter(toBusinessDay("2026-09-18"), "WEEKLY", toBusinessDay("2026-09-25"))).toBe(
      "2026-10-02",
    );
  });
});

describe("how pressing an open task is", () => {
  const today = toBusinessDay("2026-09-25");

  it("reads a past day as overdue and the day itself as today", () => {
    expect(taskUrgency(toBusinessDay("2026-09-24"), today, 7)).toBe("OVERDUE");
    expect(taskUrgency(toBusinessDay("2026-01-01"), today, 7)).toBe("OVERDUE");
    expect(taskUrgency(toBusinessDay("2026-09-25"), today, 7)).toBe("TODAY");
  });

  it("reads the coming week as soon, and beyond it as later", () => {
    expect(taskUrgency(toBusinessDay("2026-09-26"), today, 7)).toBe("SOON");
    expect(taskUrgency(toBusinessDay("2026-10-02"), today, 7)).toBe("SOON");
    expect(taskUrgency(toBusinessDay("2026-10-03"), today, 7)).toBe("LATER");
  });

  it('reads "soon" through the window the manager set', () => {
    expect(taskUrgency(toBusinessDay("2026-10-02"), today, 3)).toBe("LATER");
    expect(taskUrgency(toBusinessDay("2026-09-28"), today, 3)).toBe("SOON");
  });

  it("has nothing to say about a task with no day", () => {
    expect(taskUrgency(null, today, 7)).toBe("UNDATED");
  });
});

describe("the to-do list's sections", () => {
  const today = toBusinessDay("2026-09-15");
  const task = (id: string, dueOn: string | null) => ({
    id,
    dueOn: dueOn === null ? null : toBusinessDay(dueOn),
  });

  it("files late, today's, coming and undated tasks apart, soon ones with the later", () => {
    const sections = tasksBySection(
      [
        task("late", "2026-09-14"),
        task("today", "2026-09-15"),
        task("soon", "2026-09-17"),
        task("later", "2026-12-01"),
        task("whenever", null),
      ],
      today,
    );
    const ids = (key: keyof typeof sections) => sections[key].map((entry) => entry.id);
    expect(ids("OVERDUE")).toEqual(["late"]);
    expect(ids("TODAY")).toEqual(["today"]);
    expect(ids("LATER")).toEqual(["soon", "later"]);
    expect(ids("UNDATED")).toEqual(["whenever"]);
  });
});
