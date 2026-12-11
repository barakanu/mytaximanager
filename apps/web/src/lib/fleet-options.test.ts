import { describe, expect, it, vi } from "vitest";

vi.mock("@mtm/services", () => ({}));

const { withCurrent } = await import("./fleet-options");

const sold = { id: "m-sold", number: 3 };
const offered = [
  { id: "m-1", number: 1 },
  { id: "m-2", number: 2 },
];

describe("withCurrent", () => {
  it("keeps the record's own choice first when it is no longer offered", () => {
    expect(withCurrent(offered, sold)).toEqual([sold, ...offered]);
  });

  it("offers the list as it is when the choice is already in it, or there is none", () => {
    expect(withCurrent(offered, offered[1])).toBe(offered);
    expect(withCurrent(offered, null)).toBe(offered);
    expect(withCurrent(offered, undefined)).toBe(offered);
  });
});
