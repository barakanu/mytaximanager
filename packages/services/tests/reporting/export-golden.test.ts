import { readFile, writeFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { DATASETS, type Dataset, streamCsv } from "../../src/reporting/export";
import { readCsv } from "../support/csv";
import { FIXTURE_FROM, FIXTURE_TO, seedExportFixture } from "./export-fixture";
import { resetDatabase } from "../support/helpers";

/**
 * The exports, byte for byte.
 *
 * Each dataset is read from the stream the download route serves and compared
 * with a copy kept in `golden/`: the byte-order mark, the CRLF row endings, the
 * quoting, the order of the rows and every figure in them. A change to any of
 * those is a change to a file an accountant has already opened, so it has to
 * show up here as a diff someone chose to make.
 *
 * The same file has to come out however many rows a page holds. The fixture
 * ties several records on their day and `createdAt`, so a page of one, two or
 * three rows stops between two rows only their identifier orders: a boundary
 * that skipped or repeated a row would change the file.
 *
 * `UPDATE_GOLDEN=1` rewrites the copies. `.gitattributes` keeps git from
 * turning their CRLF into LF on checkout.
 */

beforeAll(async () => {
  await resetDatabase();
  await seedExportFixture();
});

function goldenFile(dataset: Dataset): URL {
  return new URL(`./golden/export-${dataset}.csv`, import.meta.url);
}

describe.each(DATASETS)("the %s export", (dataset) => {
  it("is the file it has always been", async () => {
    const content = await readCsv(dataset, FIXTURE_FROM, FIXTURE_TO);
    if (process.env.UPDATE_GOLDEN === "1") await writeFile(goldenFile(dataset), content, "utf8");
    expect(content).toBe(await readFile(goldenFile(dataset), "utf8"));
  });

  it.each([1, 2, 3])("is the same file read %i rows at a time", async (pageSize) => {
    const chunks: string[] = [];
    for await (const chunk of streamCsv(dataset, FIXTURE_FROM, FIXTURE_TO, { pageSize })) {
      chunks.push(chunk);
    }

    expect(chunks.join("")).toBe(await readFile(goldenFile(dataset), "utf8"));
    // The header, then more than one page: the boundaries were really crossed.
    expect(chunks.length).toBeGreaterThan(2);
  });
});
