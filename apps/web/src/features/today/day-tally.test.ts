import { describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import type { DayOwed, DayRow } from "./day-row";
import { dayTally } from "./day-tally";
import type { CardState } from "./use-day-entries";

/**
 * The day's summary counts every card that is no longer open — recorded,
 * held, sending or waiting on the device — so a manager offline sees what
 * they have just typed in the total, and the target is every due
 * motorcycle's.
 */

const row = (
  motorcycleId: string,
  dailyTarget: number,
  owed: DayOwed = { kind: "DUE" },
): DayRow => ({
  motorcycleId,
  number: 1,
  make: "Boxer",
  status: "ACTIVE",
  dailyTarget,
  owed,
  driver: null,
  recorded: null,
  repaidApart: 0,
  advances: [],
  uninsured: false,
  uncoveredRider: false,
});

const entry = (amount: number) => ({ amount, type: "PARTIAL" as const, reason: null, note: null });

describe("dayTally", () => {
  it("adds what every settled card holds, wherever it is, and counts the open ones", () => {
    const rows = ["a", "b", "c", "d", "e"].map((id) => row(id, 6_000));
    const states = new Map<string, CardState>([
      ["a", { kind: "recorded", entry: entry(6_000) }],
      ["b", { kind: "held", entry: entry(5_000) }],
      ["c", { kind: "onDevice", entry: entry(4_000) }],
      ["d", { kind: "open", refusal: { key: "errors.CONFLICT" } }],
    ]);
    expect(dayTally(rows, states)).toEqual({
      collected: 15_000,
      target: 30_000,
      remaining: 2,
      total: 5,
    });
  });

  it("counts only the due days towards the target and what is left, and all takings as collected", () => {
    const rows = [
      row("due", 6_000),
      row("garage", 6_000, {
        kind: "STOOD_DOWN",
        reason: "REPAIR",
        standDownId: null,
        since: toBusinessDay("2026-09-12"),
        until: null,
      }),
      row("nobody", 6_000, { kind: "NO_DRIVER" }),
      row("sunday", 6_000, { kind: "DRIVER" }),
    ];
    // Takings typed on the driver's day are cash, and nothing more.
    const states = new Map<string, CardState>([
      ["sunday", { kind: "recorded", entry: entry(2_000) }],
    ]);
    expect(dayTally(rows, states)).toEqual({
      collected: 2_000,
      target: 6_000,
      remaining: 1,
      total: 1,
    });
  });

  it("is nothing for a fleet with nothing on the road that day", () => {
    expect(dayTally([], new Map())).toEqual({ collected: 0, target: 0, remaining: 0, total: 0 });
  });
});
