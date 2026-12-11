import { beforeAll, describe, expect, it } from "vitest";
import { businessDayToDate, toBusinessDay } from "@mtm/domain";
import {
  type ExpenseFilter,
  expenseTotalsByCategory,
  expenseTotalsByMotorcycle,
  listExpenses,
} from "../../src/documents/expenses";
import { type JournalFilter, journal } from "../../src/ledger/journal";
import { FIXTURE_FROM, FIXTURE_TO, seedExportFixture } from "../reporting/export-fixture";
import { db, resetDatabase } from "../support/helpers";
import { csvLines, readCsv } from "../support/csv";

/**
 * "Load more", past the first page.
 *
 * The cash book and the expenses screen read a page one row longer than they
 * show, and pass the last row shown as the cursor for the next one. Rows
 * written in one transaction share their day and their `createdAt`, so a page
 * can end between two rows that only their identifier tells apart. Read a page
 * of one, two or three rows at a time, every row has to arrive exactly once and
 * in the order a single read gives.
 */

beforeAll(async () => {
  await resetDatabase();
  await seedExportFixture();
});

/** Pages read the way the screens read them: `size + 1` rows, resumed after the last one shown. */
async function readPages<Row extends { id: string }>(
  size: number,
  read: (page: { limit: number; cursor?: string }) => Promise<Row[]>,
): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await read({ limit: size + 1, ...(cursor ? { cursor } : {}) });
    const shown = rows.slice(0, size);
    pages.push(shown.map((row) => row.id));
    if (rows.length <= size) return pages;
    cursor = shown.at(-1)!.id;
  }
}

describe.each<{ name: string; filter: JournalFilter }>([
  { name: "the whole journal", filter: { limit: 1_000 } },
  { name: "a period", filter: { from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 } },
  {
    name: "one account",
    filter: { from: FIXTURE_FROM, to: FIXTURE_TO, account: "CASH", limit: 1_000 },
  },
])("the journal, $name", ({ filter }) => {
  it.each([1, 2, 3])("pages %i rows at a time without skipping or repeating one", async (size) => {
    const everything = (await journal({ ...filter, limit: 1_000 })).map((entry) => entry.id);
    const pages = await readPages(size, (page) => journal({ ...filter, ...page }));

    expect(pages.flat()).toEqual(everything);
    expect(pages.length).toBeGreaterThan(2);
    expect(everything).toHaveLength(
      await db.ledgerEntry.count({
        where: {
          ...(filter.account ? { account: filter.account } : {}),
          ...(filter.from && filter.to
            ? { date: { gte: businessDayToDate(filter.from), lte: businessDayToDate(filter.to) } }
            : {}),
        },
      }),
    );
  });
});

describe("the journal's order", () => {
  it("puts the latest first, and rows written together in identifier order", async () => {
    const entries = await journal({
      from: toBusinessDay("2026-06-03"),
      to: toBusinessDay("2026-06-03"),
      limit: 1_000,
    });
    const tied = entries.filter(
      (entry) => entry.createdAt.toISOString() === "2026-06-03T16:00:00.000Z",
    );

    expect(tied.map((entry) => entry.id)).toEqual(
      tied.map((entry) => entry.id).sort((a, b) => b.localeCompare(a)),
    );
    expect(tied).toHaveLength(3);
  });
});

describe.each<{ name: string; filter: ExpenseFilter }>([
  // What the expenses screen asks for.
  {
    name: "voided included",
    filter: { from: FIXTURE_FROM, to: FIXTURE_TO, includeVoided: true, limit: 1_000 },
  },
  { name: "live only", filter: { from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 } },
  { name: "every period", filter: { includeVoided: true, limit: 1_000 } },
])("expenses, $name", ({ filter }) => {
  it.each([1, 2, 3])("page %i rows at a time without skipping or repeating one", async (size) => {
    const everything = (await listExpenses(filter)).map((expense) => expense.id);
    const pages = await readPages(size, (page) => listExpenses({ ...filter, ...page }));

    expect(pages.flat()).toEqual(everything);
    expect(new Set(everything).size).toBe(everything.length);
    expect(everything.length).toBeGreaterThan(size);
  });
});

describe("every expense of a period", () => {
  it("lists every one, latest first, voided left out unless asked for", async () => {
    const live = await listExpenses({ from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 });
    const all = await listExpenses({
      from: FIXTURE_FROM,
      to: FIXTURE_TO,
      includeVoided: true,
      limit: 1_000,
    });

    expect(all).toHaveLength(5);
    expect(live).toHaveLength(4);
    expect(live.every((expense) => expense.voidedAt === null)).toBe(true);
    expect(all.map((expense) => expense.description)).toEqual([
      // 2 June: the three written together, by descending identifier, then the
      // one written a millisecond before them; then 1 June.
      'Chain, "urgent"\nand labour',
      "=1+1 brake pads",
      "Fuel",
      "Road tax",
      "Parking",
    ]);
  });
});

/**
 * "Load more" that keeps what was already loaded: every row from the newest
 * down to the last one shown, read backwards from it, then the page after it.
 */
async function readAccumulated<Row extends { id: string }>(
  size: number,
  read: (page: { limit: number; cursor?: string; through?: string }) => Promise<Row[]>,
): Promise<string[][]> {
  const screens: string[][] = [];
  let through: string | undefined;
  for (;;) {
    const [head, tail] = through
      ? await Promise.all([
          read({ through, limit: 1_000 }),
          read({ cursor: through, limit: size + 1 }),
        ])
      : [[], await read({ limit: size + 1 })];
    const shown = [...head, ...tail.slice(0, size)];
    screens.push(shown.map((row) => row.id));
    if (tail.length <= size) return screens;
    through = shown.at(-1)!.id;
  }
}

describe("load more that keeps the rows already shown", () => {
  it.each([1, 2])("grows the journal %i rows at a time, in order", async (size) => {
    const filter: JournalFilter = { from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 };
    const everything = (await journal({ ...filter, limit: 1_000 })).map((entry) => entry.id);
    const screens = await readAccumulated(size, (page) => journal({ ...filter, ...page }));

    screens.forEach((screen, index) => {
      expect(screen).toEqual(everything.slice(0, Math.min(everything.length, (index + 1) * size)));
    });
    expect(screens.at(-1)).toEqual(everything);
  });

  it.each([1, 2])("grows the expenses %i rows at a time, in order", async (size) => {
    const filter: ExpenseFilter = {
      from: FIXTURE_FROM,
      to: FIXTURE_TO,
      includeVoided: true,
      limit: 1_000,
    };
    const everything = (await listExpenses(filter)).map((expense) => expense.id);
    const screens = await readAccumulated(size, (page) => listExpenses({ ...filter, ...page }));

    expect(screens.at(-1)).toEqual(everything);
    expect(screens[0]).toHaveLength(size);
  });

  it("stops reading backwards at the limit, keeping the rows nearest the one named", async () => {
    const everything = await journal({ from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 });
    const fifth = everything[4]!;
    const nearest = await journal({
      from: FIXTURE_FROM,
      to: FIXTURE_TO,
      through: fifth.id,
      limit: 2,
    });
    expect(nearest.map((entry) => entry.id)).toEqual([everything[3]!.id, fifth.id]);
  });
});

describe("expenses of one category or one motorcycle", () => {
  const period = { from: FIXTURE_FROM, to: FIXTURE_TO, limit: 1_000 };

  it("lists, pages and totals within the filter", async () => {
    const fuel = await listExpenses({ ...period, includeVoided: true, category: "FUEL" });
    expect(fuel.map((expense) => expense.description)).toEqual(["Fuel"]);

    const general = await listExpenses({ ...period, includeVoided: true, motorcycleId: null });
    expect(general.map((expense) => expense.description)).toEqual(["Fuel", "Road tax", "Parking"]);

    const paged = await readPages(1, (page) =>
      listExpenses({ ...period, includeVoided: true, motorcycleId: null, ...page }),
    );
    expect(paged.flat()).toEqual(general.map((expense) => expense.id));

    const byCategory = await expenseTotalsByCategory(FIXTURE_FROM, FIXTURE_TO, {
      motorcycleId: null,
    });
    expect(byCategory.map((row) => [row.category, row.total])).toEqual([
      ["ADMINISTRATIVE", 25_000],
      ["FUEL", 2_000],
      ["OTHER", 1_500],
    ]);
    const byMotorcycle = await expenseTotalsByMotorcycle(FIXTURE_FROM, FIXTURE_TO, {
      category: "REPAIR",
    });
    expect(byMotorcycle.map((row) => row.total)).toEqual([12_500]);
  });

  it("exports what the filtered list shows", async () => {
    const general = csvLines(
      await readCsv("expenses", FIXTURE_FROM, FIXTURE_TO, { expenses: { motorcycleId: null } }),
    );
    expect(general).toHaveLength(4);
    const repair = csvLines(
      await readCsv("expenses", FIXTURE_FROM, FIXTURE_TO, {
        pageSize: 1,
        expenses: { category: "REPAIR" },
      }),
    );
    expect(repair).toHaveLength(2);
    expect(repair[1]).toContain("Roadside garage");
    // Any other dataset is not narrowed.
    const revenues = csvLines(
      await readCsv("revenues", FIXTURE_FROM, FIXTURE_TO, { expenses: { category: "FUEL" } }),
    );
    expect(revenues.length).toBeGreaterThan(1);
  });
});
