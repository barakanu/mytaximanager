import { describe, expect, it } from "vitest";
import { type BusinessDay, toBusinessDay } from "@mtm/domain";
import {
  groupByDay,
  groupMovements,
  movementKey,
  sourceCorrectsId,
  type JournalLeg,
  type SourceOfLine,
} from "./journal";

const leg = (id: string, amount: number, extra: Partial<JournalLeg> = {}): JournalLeg => ({
  id,
  groupId: null,
  amount,
  ...extra,
});

describe("movementKey", () => {
  it("uses the group a transfer's legs share", () => {
    expect(movementKey(leg("a", 100, { groupId: "g" }))).toBe("g");
  });

  it("uses the record two legs came from", () => {
    expect(movementKey(leg("a", 5000, { revenue: { id: "r1" } }))).toBe("r1");
    expect(movementKey(leg("b", -12000, { expense: { id: "e1" } }))).toBe("e1");
    expect(movementKey(leg("c", 1500, { contribution: { id: "c1" } }))).toBe("c1");
    expect(movementKey(leg("d", -400, { repayment: { id: "p1" } }))).toBe("p1");
  });

  it("keeps a reversal apart from what it cancels", () => {
    // Both carry the same revenue id, by design: the journal still has to be
    // able to say what the cancelled movement was about.
    const original = leg("a", 5000, { revenue: { id: "r1" } });
    const reversal = leg("b", -5000, { revenue: { id: "r1" }, reversesId: "a" });

    expect(movementKey(reversal)).not.toBe(movementKey(original));
  });

  it("falls back to the entry itself for an adjustment, which has no source", () => {
    expect(movementKey(leg("a", -2500))).toBe("a");
  });
});

describe("groupMovements", () => {
  it("keeps an entry with no source as a movement of its own", () => {
    const movements = groupMovements([leg("a", -2500)]);

    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ key: "a", amount: -2500, internal: false });
  });

  it("adds up the two legs of a day's takings", () => {
    // The cash box and the maintenance fund, from one entry made once.
    const movements = groupMovements([
      leg("a", 5000, { revenue: { id: "r1" } }),
      leg("b", 1000, { revenue: { id: "r1" } }),
    ]);

    expect(movements).toHaveLength(1);
    expect(movements[0]?.amount).toBe(6000);
    expect(movements[0]?.entries).toHaveLength(2);
  });

  it("reports a transfer by its size rather than by its net of zero", () => {
    const movements = groupMovements([
      leg("a", -100000, { groupId: "g" }),
      leg("b", 100000, { groupId: "g" }),
    ]);

    expect(movements[0]).toMatchObject({ amount: 100000, internal: true });
  });

  it("shows a voided transfer and its reversal as two movements", () => {
    const movements = groupMovements([
      leg("c", 100000, { groupId: "g", reversesId: "a" }),
      leg("d", -100000, { groupId: "g", reversesId: "b" }),
      leg("a", -100000, { groupId: "g" }),
      leg("b", 100000, { groupId: "g" }),
    ]);

    expect(movements).toHaveLength(2);
    expect(movements.every((movement) => movement.internal)).toBe(true);
  });

  it("shows a cancelled entry and its cancellation as two movements", () => {
    const movements = groupMovements([
      leg("c", -5000, { revenue: { id: "r1" }, reversesId: "a" }),
      leg("d", -1000, { revenue: { id: "r1" }, reversesId: "b" }),
      leg("a", 5000, { revenue: { id: "r1" } }),
      leg("b", 1000, { revenue: { id: "r1" } }),
    ]);

    expect(movements).toHaveLength(2);
    expect(movements[0]?.amount).toBe(-6000);
    expect(movements[1]?.amount).toBe(6000);
  });

  it("holds the order the journal returned, newest movement first", () => {
    const movements = groupMovements([
      leg("c", 500),
      leg("a", 5000, { revenue: { id: "r1" } }),
      leg("b", 1000, { revenue: { id: "r1" } }),
      leg("d", -300),
    ]);

    expect(movements.map((movement) => movement.key)).toEqual(["c", "r1", "d"]);
  });

  it("groups legs the journal did not return next to each other", () => {
    const movements = groupMovements([
      leg("a", 5000, { revenue: { id: "r1" } }),
      leg("b", -2000, { expense: { id: "e1" } }),
      leg("c", 1000, { revenue: { id: "r1" } }),
    ]);

    expect(movements).toHaveLength(2);
    expect(movements[0]).toMatchObject({ key: "r1", amount: 6000 });
    expect(movements[1]).toMatchObject({ key: "e1", amount: -2000 });
  });

  it("returns nothing for an empty journal", () => {
    expect(groupMovements([])).toEqual([]);
  });
});

describe("groupByDay", () => {
  const row = (id: string, date: string, amount: number) => ({
    id,
    date: toBusinessDay(date),
    amount,
  });
  const byDate = (entry: { date: BusinessDay }) => entry.date;
  const byAmount = (entry: { amount: number }) => entry.amount;

  it("writes each day once, its rows under it, newest day first", () => {
    const days = groupByDay(
      [
        row("a", "2026-09-25", 6000),
        row("b", "2026-09-25", 1000),
        row("c", "2026-09-24", -12000),
        row("d", "2026-09-22", 6000),
      ],
      byDate,
    );

    expect(days.map((entry) => entry.day)).toEqual(["2026-09-25", "2026-09-24", "2026-09-22"]);
    expect(days.map((entry) => entry.rows.map((r) => r.id))).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(days.every((entry) => entry.balance === undefined)).toBe(true);
  });

  it("carries the closing balance onto the newest day and works backwards from it", () => {
    const days = groupByDay(
      [
        row("a", "2026-09-25", 6000),
        row("b", "2026-09-25", 1000),
        row("c", "2026-09-24", -12000),
        row("d", "2026-09-22", 6000),
      ],
      byDate,
      { closing: 1_208_000, amountOf: byAmount },
    );

    // The end of the 25th is the period's close; the 24th ended before the
    // 25th's 7 000 came in; the 22nd before the 24th's 12 000 went out.
    expect(days.map((entry) => entry.balance)).toEqual([1_208_000, 1_201_000, 1_213_000]);
  });

  it("rules a day cut by the page correctly, since its own rows are not needed", () => {
    // A page that ends inside the 24th: the 24th's balance is still what the
    // 25th left, whatever rows of the 24th the next page holds.
    const days = groupByDay(
      [row("a", "2026-09-25", 6000), row("c", "2026-09-24", -12000)],
      byDate,
      { closing: 1_208_000, amountOf: byAmount },
    );

    expect(days[1]?.balance).toBe(1_202_000);
  });

  it("groups by adjacency, as the journal returns a day's rows together", () => {
    // Two runs of one date would mean the input was not the journal's; they
    // are ruled twice rather than silently merged out of order.
    const days = groupByDay(
      [row("a", "2026-09-25", 1), row("b", "2026-09-24", 1), row("c", "2026-09-25", 1)],
      byDate,
    );

    expect(days.map((entry) => entry.day)).toEqual(["2026-09-25", "2026-09-24", "2026-09-25"]);
  });

  it("returns nothing for an empty page", () => {
    expect(groupByDay([], byDate)).toEqual([]);
  });
});

describe("sourceCorrectsId", () => {
  const none: SourceOfLine = {
    revenue: null,
    expense: null,
    contribution: null,
    repayment: null,
    debt: null,
    sale: null,
    payout: null,
  };

  it("names the record a correction replaced, whichever document the line is for", () => {
    expect(sourceCorrectsId({ ...none, revenue: { id: "r-2", correctsId: "r-1" } })).toBe("r-1");
    expect(sourceCorrectsId({ ...none, sale: { id: "s-2", correctsId: "s-1" } })).toBe("s-1");
  });

  it("is nothing for an original, and for a line that names no record", () => {
    expect(sourceCorrectsId({ ...none, expense: { id: "e-1" } })).toBeNull();
    expect(sourceCorrectsId({ ...none, expense: { id: "e-1", correctsId: null } })).toBeNull();
    expect(sourceCorrectsId({ ...none, kind: "TRANSFER", groupId: "g-1" })).toBeNull();
  });
});
