/**
 * A long list read a page at a time, where each "load more" adds a page below
 * the ones already on screen instead of replacing them.
 *
 * The state lives in the URL as `?through=<id>`: the last row the reader has
 * already been shown. Loading the page means reading every row down to that one
 * (backwards from it, on the same index) and the page after it (forwards from
 * it) — two keyset reads, however deep the reader has gone. A link with
 * `through` dropped goes back to the latest page.
 *
 * Bounded: past `MOST_ROWS` rows the newest are left off and the screen says so,
 * rather than a phone rendering an unbounded table.
 */

export const PAGE_SIZE = 60;
export const MOST_ROWS = 600;

export interface PageRequest {
  readonly limit: number;
  /** Rows after this one. */
  readonly cursor?: string;
  /** Rows from the newest down to and including this one. */
  readonly through?: string;
}

export interface AccumulatedPage<Row> {
  readonly rows: readonly Row[];
  /** What `through` becomes for the next "load more", when there is more. */
  readonly next: string | undefined;
  /** The newest rows were left off to stay within `MOST_ROWS`. */
  readonly truncated: boolean;
}

export async function accumulatedPage<Row extends { readonly id: string }>(
  through: string | undefined,
  read: (request: PageRequest) => Promise<readonly Row[]>,
): Promise<AccumulatedPage<Row>> {
  if (through) {
    const [head, tail] = await Promise.all([
      read({ through, limit: MOST_ROWS }),
      read({ cursor: through, limit: PAGE_SIZE + 1 }),
    ]);
    // An identifier that names no row (a hand-edited link) reads as nothing:
    // start again from the latest page rather than show an empty list.
    if (head.length > 0) {
      const rows = [...head, ...tail.slice(0, PAGE_SIZE)];
      return {
        rows,
        next: tail.length > PAGE_SIZE ? rows.at(-1)?.id : undefined,
        truncated: head.length === MOST_ROWS,
      };
    }
  }
  const first = await read({ limit: PAGE_SIZE + 1 });
  const rows = first.slice(0, PAGE_SIZE);
  return {
    rows,
    next: first.length > PAGE_SIZE ? rows.at(-1)?.id : undefined,
    truncated: false,
  };
}
