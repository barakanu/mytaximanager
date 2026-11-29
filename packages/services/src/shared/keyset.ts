/**
 * Reading a table in pages, each one starting where the last one stopped.
 *
 * An offset (`skip: 4000`) makes the database walk past every row already sent
 * before it finds the next one, so the last page of a year costs as much as the
 * whole year. A keyset page asks for the rows that sort after the last row it
 * read instead, which an index answers directly however far in the read is.
 *
 * It only works over an order no two rows can share. Rows written in one
 * transaction share their day and their `createdAt` to the millisecond, so
 * every order used here ends on the row's identifier: without it, a page that
 * stopped between two such rows would skip the second or send it twice.
 */

/**
 * One key of an ascending order, as the conditions a page boundary needs: rows
 * level with the last row read on this key, rows past it, and — for the leading
 * key — rows at or past it.
 */
export interface SortKey<Where> {
  readonly level: Where;
  readonly past: Where;
  readonly atLeast: Where;
}

/** A key read straight off one column of the row. */
export function sortKey<const Field extends string, Value>(
  field: Field,
  value: Value,
): SortKey<Record<Field, Value | { gt: Value } | { gte: Value }>> {
  return {
    level: { [field]: value } as Record<Field, Value>,
    past: { [field]: { gt: value } } as Record<Field, { gt: Value }>,
    atLeast: { [field]: { gte: value } } as Record<Field, { gte: Value }>,
  };
}

/** Any of the conditions a set of keys is made of. */
type ConditionOf<Keys extends readonly SortKey<object>[]> = Keys[number][
  "level" | "past" | "atLeast"];

/**
 * The rows that sort strictly after the last row read.
 *
 * Keys are given most significant first. A row comes later if it is past the
 * first key, or level on it and past the second, and so on down to the
 * identifier — the same comparison a tuple `(a, b, id) > (x, y, z)` makes.
 *
 * That OR says exactly which rows come next, but PostgreSQL cannot start an
 * index scan from it: it walks the index from the start of the period and
 * filters its way to the boundary, so the last page of a year's journal
 * stepped over every row sent before it — the cost keyset paging exists to
 * avoid. The plain `first key >= last value` beside it says nothing new, and
 * is what the index starts from.
 */
export function strictlyAfter<const Keys extends readonly [SortKey<object>, ...SortKey<object>[]]>(
  keys: Keys,
): { AND: [ConditionOf<Keys>, { OR: { AND: ConditionOf<Keys>[] }[] }] } {
  return {
    AND: [
      keys[0].atLeast,
      {
        OR: keys.map((key, index) => ({
          AND: [...keys.slice(0, index).map((earlier) => earlier.level), key.past],
        })),
      },
    ],
  };
}

/**
 * Every row of a read, one page at a time.
 *
 * `fetchPage` receives the last row of the previous page (null for the first)
 * and how many rows to return; it must order its rows by the keys it resumes
 * from. A page shorter than `pageSize` is the last one, so a read that ends on
 * an exact multiple costs one more, empty, query.
 */
export async function* keysetPages<Row>(
  pageSize: number,
  fetchPage: (last: Row | null, take: number) => Promise<readonly Row[]>,
): AsyncGenerator<readonly Row[]> {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    throw new RangeError(`A page holds at least one row, not ${pageSize}`);
  }
  let last: Row | null = null;
  for (;;) {
    const page = await fetchPage(last, pageSize);
    if (page.length === 0) return;
    yield page;
    if (page.length < pageSize) return;
    last = page[page.length - 1]!;
  }
}
