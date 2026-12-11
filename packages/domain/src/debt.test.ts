import { describe, expect, it } from "vitest";
import { toBusinessDay } from "./calendar/business-day";
import {
  debtPartyName,
  debtStanding,
  dueDateBreaches,
  isDueSoon,
  isOverdue,
  rankByUrgency,
} from "./debt";

describe("debtPartyName", () => {
  it("names a supplier balance by its counterparty", () => {
    expect(debtPartyName({ counterparty: "Garage Curie", driver: null })).toBe("Garage Curie");
  });

  it("names an advance by its driver, and by nobody once the driver is anonymised", () => {
    expect(debtPartyName({ counterparty: null, driver: { name: "Marie Curie" } })).toBe(
      "Marie Curie",
    );
    expect(debtPartyName({ counterparty: null, driver: { name: "" } })).toBeNull();
    expect(debtPartyName({ counterparty: null, driver: null })).toBeNull();
  });
});

describe("dueDateBreaches", () => {
  const contractedOn = toBusinessDay("2026-09-07");

  it("accepts a debt with no due date, one due that day, and one due later", () => {
    for (const dueOn of [null, undefined, contractedOn, toBusinessDay("2026-09-21")]) {
      expect(dueDateBreaches({ contractedOn, dueOn })).toEqual([]);
    }
  });

  it("refuses a debt due before the day it was contracted", () => {
    expect(dueDateBreaches({ contractedOn, dueOn: toBusinessDay("2026-09-06") })).toEqual([
      expect.objectContaining({ field: "dueOn", messageKey: "debt.dueBeforeContracted" }),
    ]);
  });
});

describe("isOverdue", () => {
  const asOf = toBusinessDay("2026-09-15");
  const open = (dueOn: string | null) => ({
    isVoided: false,
    isSettled: false,
    dueOn: dueOn === null ? null : toBusinessDay(dueOn),
  });

  it("is late once the due day has passed, and not on the day itself", () => {
    expect(isOverdue(open("2026-09-14"), asOf)).toBe(true);
    expect(isOverdue(open("2026-09-15"), asOf)).toBe(false);
    expect(isOverdue(open(null), asOf)).toBe(false);
  });

  it("never counts a settled, a voided or a written-off debt as late", () => {
    expect(isOverdue({ ...open("2026-09-01"), isSettled: true }, asOf)).toBe(false);
    expect(isOverdue({ ...open("2026-09-01"), isVoided: true }, asOf)).toBe(false);
    expect(isOverdue({ ...open("2026-09-01"), isWrittenOff: true }, asOf)).toBe(false);
  });

  it("counts nothing down on a written-off debt", () => {
    const writtenOff = { ...open("2026-09-20"), isWrittenOff: true };
    expect(debtStanding(writtenOff, asOf)).toEqual({ overdue: false, dueInDays: null });
  });
});

describe("debtStanding", () => {
  const day = toBusinessDay("2026-09-15");
  const due = (
    dueOn: string | null,
    rest: Partial<{ isSettled: boolean; isVoided: boolean }> = {},
  ) => ({
    isVoided: false,
    isSettled: false,
    dueOn: dueOn === null ? null : toBusinessDay(dueOn),
    ...rest,
  });

  it("counts the days to a due date inclusive of both ends", () => {
    expect(debtStanding(due("2026-09-16"), day)).toEqual({ overdue: false, dueInDays: 1 });
    expect(debtStanding(due("2026-09-15"), day)).toEqual({ overdue: false, dueInDays: 0 });
  });

  it("has nothing to count down to when late, open-ended, settled or voided", () => {
    expect(debtStanding(due("2026-09-10"), day)).toEqual({ overdue: true, dueInDays: null });
    expect(debtStanding(due(null), day)).toEqual({ overdue: false, dueInDays: null });
    expect(debtStanding(due("2026-09-20", { isSettled: true }), day).dueInDays).toBeNull();
    expect(debtStanding(due("2026-09-20", { isVoided: true }), day).dueInDays).toBeNull();
  });

  it("flags a late debt and one due within the week, not one due later", () => {
    expect(isDueSoon(debtStanding(due("2026-09-10"), day), 7)).toBe(true);
    expect(isDueSoon(debtStanding(due("2026-09-22"), day), 7)).toBe(true);
    expect(isDueSoon(debtStanding(due("2026-09-23"), day), 7)).toBe(false);
    expect(isDueSoon(debtStanding(due(null), day), 7)).toBe(false);
  });

  it("flags within the window the manager set", () => {
    expect(isDueSoon(debtStanding(due("2026-09-23"), day), 14)).toBe(true);
    expect(isDueSoon(debtStanding(due("2026-09-22"), day), 3)).toBe(false);
  });
});

describe("rankByUrgency", () => {
  const row = (id: string, overdue: boolean, outstanding: number) => ({
    id,
    outstanding,
    standing: { overdue, dueInDays: null },
  });

  it("puts what is late first, then the largest balance, and leaves the input alone", () => {
    const debts = [row("small", false, 1_000), row("late", true, 500), row("large", false, 9_000)];
    expect(rankByUrgency(debts).map((debt) => debt.id)).toEqual(["late", "large", "small"]);
    expect(debts.map((debt) => debt.id)).toEqual(["small", "late", "large"]);
  });
});
