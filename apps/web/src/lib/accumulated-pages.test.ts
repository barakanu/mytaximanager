import { describe, expect, it } from "vitest";
import { MOST_ROWS, PAGE_SIZE, accumulatedPage, type PageRequest } from "./accumulated-pages";

/** A newest-first list of rows, read the way the services read one. */
function table(size: number) {
  const rows = Array.from({ length: size }, (_, index) => ({ id: `row-${size - index}` }));
  const requests: PageRequest[] = [];
  const read = async (request: PageRequest) => {
    requests.push(request);
    if (request.through) {
      const at = rows.findIndex((row) => row.id === request.through);
      if (at < 0) return [];
      return rows.slice(Math.max(0, at + 1 - request.limit), at + 1);
    }
    const start = request.cursor ? rows.findIndex((row) => row.id === request.cursor) + 1 : 0;
    return rows.slice(start, start + request.limit);
  };
  return { rows, requests, read };
}

describe("accumulatedPage", () => {
  it("opens on the latest page, with where to load more from", async () => {
    const { rows, read } = table(PAGE_SIZE * 2 + 5);
    const page = await accumulatedPage(undefined, read);
    expect(page.rows).toEqual(rows.slice(0, PAGE_SIZE));
    expect(page.next).toBe(rows[PAGE_SIZE - 1]!.id);
    expect(page.truncated).toBe(false);
  });

  it("keeps every page already shown and adds the next below them", async () => {
    const { rows, read } = table(PAGE_SIZE * 2 + 5);
    const second = await accumulatedPage(rows[PAGE_SIZE - 1]!.id, read);
    expect(second.rows).toEqual(rows.slice(0, PAGE_SIZE * 2));
    expect(second.next).toBe(rows[PAGE_SIZE * 2 - 1]!.id);

    const third = await accumulatedPage(second.next, read);
    expect(third.rows).toEqual(rows);
    expect(third.next).toBeUndefined();
  });

  it("leaves the newest rows off past the bound, and says so", async () => {
    const { rows, read } = table(MOST_ROWS + PAGE_SIZE * 2);
    const deep = await accumulatedPage(rows[MOST_ROWS + PAGE_SIZE - 1]!.id, read);
    expect(deep.truncated).toBe(true);
    expect(deep.rows).toHaveLength(MOST_ROWS + PAGE_SIZE);
    expect(deep.rows.at(-1)).toEqual(rows.at(-1));
  });

  it("starts again from the latest page when the row named is not there", async () => {
    const { rows, read } = table(10);
    const page = await accumulatedPage("row-that-never-was", read);
    expect(page.rows).toEqual(rows);
    expect(page.next).toBeUndefined();
  });
});
