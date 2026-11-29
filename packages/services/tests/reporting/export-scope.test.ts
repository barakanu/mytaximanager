import { beforeAll, describe, expect, it } from "vitest";
import { LEGACY_FLEET_ID } from "@mtm/database";
import { type ExpenseScope, listExpenses } from "../../src/documents/expenses";
import { FIXTURE_FROM, FIXTURE_TO, seedExportFixture } from "./export-fixture";
import { csvLines, readCsv } from "../support/csv";
import { db, resetDatabase } from "../support/helpers";

/**
 * The expenses export follows the list it was taken from.
 *
 * The expenses screen narrows its list by category, by motorcycle and by a
 * search, and promises that the download narrows with it. The export used to
 * rebuild the first two filters for itself and forget the search, so a
 * narrowed screen downloaded the whole period. Each scope below is asked of
 * both, and the export must hold exactly the rows the list shows — voided ones
 * included, since the export keeps them, marked.
 */

let motorcycleOne: string;

beforeAll(async () => {
  await resetDatabase();
  await seedExportFixture();
  motorcycleOne = (
    await db.motorcycle.findUniqueOrThrow({
      where: { fleetId_number: { fleetId: LEGACY_FLEET_ID, number: 1 } },
    })
  ).id;
});

async function exportedIds(scope: ExpenseScope): Promise<string[]> {
  const [header, ...rows] = csvLines(
    await readCsv("expenses", FIXTURE_FROM, FIXTURE_TO, { expenses: scope }),
  );
  const column = header!.split(",").indexOf("expense_id");
  // The last column: a quoted description cannot shift it.
  expect(column).toBe(header!.split(",").length - 1);
  return rows.map((row) => row.slice(row.lastIndexOf(",") + 1)).sort();
}

async function listedIds(scope: ExpenseScope): Promise<string[]> {
  const rows = await listExpenses({
    from: FIXTURE_FROM,
    to: FIXTURE_TO,
    includeVoided: true,
    limit: 100,
    ...scope,
  });
  return rows.map((row) => row.id).sort();
}

describe("the expenses export, narrowed", () => {
  it.each<[string, () => ExpenseScope]>([
    ["by a search on the supplier", () => ({ q: "garage" })],
    ["by a search on the description", () => ({ q: "FUEL" })],
    ["by category", () => ({ category: "REPAIR" })],
    ["to the costs of no motorcycle", () => ({ motorcycleId: null })],
    ["to one motorcycle and a search", () => ({ motorcycleId: motorcycleOne, q: "chain" })],
  ])("holds the rows the list shows, %s", async (_label, scope) => {
    const listed = await listedIds(scope());
    expect(listed.length).toBeGreaterThan(0);
    expect(await exportedIds(scope())).toEqual(listed);
  });

  it("holds every row of the period when nothing narrows it", async () => {
    const everything = await listedIds({});
    expect(await exportedIds({ q: "" })).toEqual(everything);
    expect((await exportedIds({ q: "no such expense" })).length).toBe(0);
  });
});
