/**
 * A page of a list a screen reads: the one way the services page one.
 *
 * Every list takes its `limit`, required: the books only grow, so a caller that
 * does not say how much it wants leaves the size of the answer to chance. The
 * rows come in an order no two of them share — the day, then when they were
 * written, then the id, which is time-ordered — so a page boundary never
 * repeats or skips one, and Prisma's cursor reads the next page from where the
 * last one stopped, on the same index. A stream (an export) reads by keyset
 * instead (`keyset.ts`).
 */
export interface Page {
  /** How many rows to read, at most. */
  readonly limit: number;
  /** The page after this row. */
  readonly cursor?: string;
  /**
   * Every row from the first down to and including this one, at most `limit`
   * of them: the pages a reader has already loaded, read again as one.
   */
  readonly through?: string;
}

/** The `take`, `skip` and `cursor` a Prisma read of this page needs. */
export function cursorPage(page: Page): {
  readonly take: number;
  readonly skip?: number;
  readonly cursor?: { readonly id: string };
} {
  // Read backwards from the row, towards the first: the same index, the other
  // way, returned in the order asked for.
  if (page.through) return { take: -page.limit, cursor: { id: page.through } };
  return { take: page.limit, ...(page.cursor ? { skip: 1, cursor: { id: page.cursor } } : {}) };
}
