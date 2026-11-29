import { describe, expect, it } from "vitest";
import type { OutstandingByType, OutstandingList, StandingDebt } from "@mtm/services";
import { lateDebtsToSettle, openDebtsStanding } from "./open-debts";

function debt(id: string, overdue: boolean, outstanding: number): StandingDebt {
  return {
    id,
    outstanding,
    standing: { overdue, dueInDays: overdue ? null : 3 },
  } as StandingDebt;
}

function list(debts: readonly StandingDebt[]): OutstandingList {
  return {
    debts,
    total: debts.reduce((sum, row) => sum + row.outstanding, 0),
    lateCount: debts.filter((row) => row.standing.overdue).length,
  };
}

function owed(partial: Partial<OutstandingByType>): OutstandingByType {
  const empty = list([]);
  return {
    suppliers: partial.suppliers ?? empty,
    advances: partial.advances ?? empty,
    arrears: partial.arrears ?? empty,
  };
}

describe("openDebtsStanding", () => {
  it("is empty when nothing is owed", () => {
    expect(openDebtsStanding(owed({}))).toEqual({ openCount: 0, lateCount: 0 });
  });

  it("counts every open debt and every late one, both ways", () => {
    expect(
      openDebtsStanding(
        owed({
          suppliers: list([debt("a", true, 1_000), debt("b", false, 2_000)]),
          advances: list([
            debt("c", false, 3_000),
            debt("d", false, 4_000),
            debt("e", false, 5_000),
          ]),
          arrears: list([debt("f", true, 6_000)]),
        }),
      ),
    ).toEqual({ openCount: 6, lateCount: 2 });
  });
});

describe("lateDebtsToSettle", () => {
  it("keeps only overdue debts, largest first, capped", () => {
    const rows = lateDebtsToSettle(
      owed({
        suppliers: list([debt("small-late", true, 1_000), debt("open", false, 9_000)]),
        advances: list([debt("large-late", true, 8_000)]),
        arrears: list([debt("mid-late", true, 4_000)]),
      }),
      2,
    );
    expect(rows.map((row) => row.id)).toEqual(["large-late", "mid-late"]);
  });
});
