import { describe, expect, it } from "vitest";
import { keysetPages, sortKey, strictlyAfter } from "./keyset";

/**
 * Paging without offsets, away from the database.
 *
 * What the queries do with these conditions is checked against PostgreSQL in
 * the export and journal tests; this file pins the two pieces that decide
 * where a page resumes.
 */

describe("strictlyAfter", () => {
  it("compares keys the way a tuple does, most significant first", () => {
    expect(
      strictlyAfter([sortKey("date", "d"), sortKey("createdAt", "t"), sortKey("id", "i")]),
    ).toEqual({
      AND: [
        { date: { gte: "d" } },
        {
          OR: [
            { AND: [{ date: { gt: "d" } }] },
            { AND: [{ date: "d" }, { createdAt: { gt: "t" } }] },
            { AND: [{ date: "d" }, { createdAt: "t" }, { id: { gt: "i" } }] },
          ],
        },
      ],
    });
  });

  it("bounds the leading key on its own, so an index can start at the boundary", () => {
    // The OR alone is exact, but no index scan can start from it.
    const [bound] = strictlyAfter([sortKey("date", "d"), sortKey("id", "i")]).AND;
    expect(bound).toEqual({ date: { gte: "d" } });
  });

  it("takes a key that is not a column of the row", () => {
    const number = {
      level: { motorcycle: { number: 3 } },
      past: { motorcycle: { number: { gt: 3 } } },
      atLeast: { motorcycle: { number: { gte: 3 } } },
    };
    const [, after] = strictlyAfter([number, sortKey("id", "i")]).AND;
    expect(after.OR[1]).toEqual({
      AND: [{ motorcycle: { number: 3 } }, { id: { gt: "i" } }],
    });
  });
});

/** A sorted table of numbers, read the way a keyset query reads it. */
function table(size: number) {
  const rows = Array.from({ length: size }, (_, index) => index + 1);
  const queries: (number | null)[] = [];
  const fetchPage = async (last: number | null, take: number) => {
    queries.push(last);
    return rows.filter((row) => last === null || row > last).slice(0, take);
  };
  return { rows, queries, fetchPage };
}

async function readAll<Row>(pages: AsyncIterable<readonly Row[]>): Promise<Row[][]> {
  const read: Row[][] = [];
  for await (const page of pages) read.push([...page]);
  return read;
}

describe("keysetPages", () => {
  it("resumes each page after the last row of the one before", async () => {
    const { queries, fetchPage } = table(5);
    expect(await readAll(keysetPages(2, fetchPage))).toEqual([[1, 2], [3, 4], [5]]);
    expect(queries).toEqual([null, 2, 4]);
  });

  it("stops on a short page without asking again", async () => {
    const { queries, fetchPage } = table(3);
    expect(await readAll(keysetPages(10, fetchPage))).toEqual([[1, 2, 3]]);
    expect(queries).toEqual([null]);
  });

  it("asks once more after a full last page, and yields nothing for it", async () => {
    const { queries, fetchPage } = table(4);
    expect(await readAll(keysetPages(2, fetchPage))).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(queries).toEqual([null, 2, 4]);
  });

  it("yields no page for an empty read", async () => {
    const { fetchPage } = table(0);
    expect(await readAll(keysetPages(2, fetchPage))).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses a page of %s rows", async (size) => {
    const { fetchPage } = table(3);
    await expect(readAll(keysetPages(size, fetchPage))).rejects.toThrow(RangeError);
  });
});
