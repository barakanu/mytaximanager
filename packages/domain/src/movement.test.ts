import { describe, expect, it } from "vitest";
import { movementOf, movementSize } from "./movement";

describe("movementSize", () => {
  it("adds legs that pull the same way into one sum, signed", () => {
    expect(movementSize([4_000, 2_000])).toEqual({ amount: 6_000, internal: false });
    expect(movementSize([-1_500])).toEqual({ amount: -1_500, internal: false });
  });

  it("reads legs that pull both ways as money moved sideways, by its size", () => {
    expect(movementSize([-5_000, 5_000])).toEqual({ amount: 5_000, internal: true });
  });
});

describe("movementOf", () => {
  const line = (id: string, amount: number, reversesId: string | null = null) => ({
    id,
    amount,
    reversesId,
  });

  it("keeps the legs apart from the void that cancels them", () => {
    const lines = [
      line("out", -5_000),
      line("in", 5_000),
      line("undo-out", 5_000, "out"),
      line("undo-in", -5_000, "in"),
    ];
    const movement = movementOf(lines);
    expect(movement.legs.map((leg) => leg.id)).toEqual(["out", "in"]);
    expect(movement.reversal?.id).toBe("undo-out");
    expect(movement).toMatchObject({ amount: 5_000, internal: true });
  });

  it("stands while nothing reverses it, and keeps an adjustment's direction", () => {
    const movement = movementOf([line("adjustment", -2_000)]);
    expect(movement.reversal).toBeNull();
    expect(movement).toMatchObject({ amount: -2_000, internal: false });
  });
});
