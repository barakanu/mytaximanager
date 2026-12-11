import { describe, expect, it } from "vitest";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { LIST_LIMIT, capitalLists, shown } from "./capital-lists";

describe("the capital's two lists", () => {
  it("shows the latest rows of each by default, and reads one more to know there are more", () => {
    const lists = capitalLists({});
    expect(lists.every("contributions")).toBe(false);
    expect(lists.limit("payouts")).toBe(LIST_LIMIT + 1);
    expect(lists.anchorIn).toBeNull();
  });

  it("opens one list whole and keeps the other as it was, both ways", () => {
    const lists = capitalLists({ payouts: "all" });
    expect(lists.limit("payouts")).toBe(MOST_ROWS + 1);
    expect(lists.showAll("contributions")).toBe("/capital?contributions=all&payouts=all");
    expect(lists.latest("payouts")).toBe("/capital");
    expect(lists.latest("contributions")).toBe("/capital?payouts=all");
    // The anchor goes in the one list opened whole, and nowhere when both are.
    expect(lists.anchorIn).toBe("payouts");
    expect(capitalLists({ payouts: "all", contributions: "all" }).anchorIn).toBeNull();
  });

  it("cuts a list at what it shows and says so only when rows are left out", () => {
    const rows = Array.from({ length: LIST_LIMIT + 1 }, (_, index) => index);
    expect(shown(rows, false)).toMatchObject({ more: true, cutAt: LIST_LIMIT });
    expect(shown(rows, false).rows).toHaveLength(LIST_LIMIT);
    expect(shown(rows.slice(0, 3), false)).toEqual({
      rows: [0, 1, 2],
      more: false,
      cutAt: undefined,
    });
  });
});
