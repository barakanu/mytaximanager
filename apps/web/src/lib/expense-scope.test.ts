import { describe, expect, it } from "vitest";
import { expenseScopeQuery, readExpenseScope } from "./expense-scope";

const MOTORCYCLE = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";

describe("readExpenseScope", () => {
  it("reads a category and a motorcycle", () => {
    expect(readExpenseScope({ category: "REPAIR", motorcycle: MOTORCYCLE })).toEqual({
      category: "REPAIR",
      motorcycleId: MOTORCYCLE,
    });
  });

  it("reads general costs as no motorcycle, which is not the same as any", () => {
    expect(readExpenseScope({ motorcycle: "general" })).toEqual({ motorcycleId: null });
    expect(readExpenseScope({})).toEqual({});
  });

  it("ignores what is not a category or a motorcycle", () => {
    expect(readExpenseScope({ category: "LUNCH", motorcycle: "7" })).toEqual({});
    expect(readExpenseScope({ category: ["FUEL", "REPAIR"] })).toEqual({ category: "FUEL" });
  });

  it("ignores an id no motorcycle could have been given", () => {
    // Thirty-two hex digits the `uuid` column would accept, naming a version
    // neither Prisma nor the browser mints: no such motorcycle exists, so the
    // filter is dropped rather than carried into a query that finds nothing.
    expect(readExpenseScope({ motorcycle: "550e8400-e29b-01d4-0716-446655440000" })).toEqual({});
  });

  it("writes the scope back the way it is read", () => {
    for (const scope of [
      {},
      { category: "FUEL" as const },
      { motorcycleId: null },
      { category: "REPAIR" as const, motorcycleId: MOTORCYCLE },
    ]) {
      expect(readExpenseScope(expenseScopeQuery(scope))).toEqual(scope);
    }
  });
});
