import { beforeEach, describe, expect, it } from "vitest";
import { expenseCategoriesForEntry, isOperatingCategory, toBusinessDay } from "@mtm/domain";
import { recordExpense } from "../../src/documents/expenses";
import { periodFigures } from "../../src/reporting/dashboard";
import { profitabilityReport } from "../../src/reporting/profitability";
import { operatingExpenses } from "../../src/reporting/week";
import { createManager, createMotorcycle, mutationId, resetDatabase } from "../support/helpers";
import { TODAY } from "../support/clock";

/**
 * "Buying a motorcycle is capital, not cost" is one rule, `isOperatingCategory`,
 * read in JavaScript by the week and the month and in SQL — as the list the
 * domain names — by the period figures and the profitability. One expense of
 * every category an entry form offers, and the three costs must be the same
 * sum, the one the domain predicate picks out.
 */

const DAY = toBusinessDay("2026-09-07");

beforeEach(async () => {
  await resetDatabase();
});

describe("operating costs", () => {
  it("leave out exactly the categories the domain calls capital, in SQL as in code", async () => {
    const manager = await createManager();
    const motorcycle = await createMotorcycle();
    const categories = expenseCategoriesForEntry();
    let operating = 0;
    for (const [index, category] of categories.entries()) {
      const amount = 1_000 * (index + 1);
      if (isOperatingCategory(category)) operating += amount;
      await recordExpense(
        {
          clientMutationId: mutationId(),
          date: DAY,
          category,
          amount,
          account: "CASH",
          motorcycleId: motorcycle.id,
          description: category,
          supplier: null,
        },
        manager,
      );
    }
    expect(categories.some((category) => !isOperatingCategory(category))).toBe(true);

    expect((await periodFigures(DAY, DAY)).expenses).toBe(operating);
    expect((await operatingExpenses(DAY, DAY)).total).toBe(operating);
    // As the books stand now: the expenses were written today, whatever day they carry.
    const [profitability] = await profitabilityReport(TODAY);
    expect(profitability?.operatingCosts).toBe(operating);
  });
});
