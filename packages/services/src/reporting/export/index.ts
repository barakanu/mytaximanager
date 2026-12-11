import { type BusinessDay } from "@mtm/domain";
import type { ExpenseScope } from "../../documents/expenses";
import { contributions } from "./datasets/contributions";
import { debts } from "./datasets/debts";
import { expenses } from "./datasets/expenses";
import { journal } from "./datasets/journal";
import { payouts } from "./datasets/payouts";
import { repayments } from "./datasets/repayments";
import { revenues } from "./datasets/revenues";
import { sales } from "./datasets/sales";
import type { CsvWriter, ExportRange } from "./writer";

/**
 * Getting the figures out.
 *
 * The books have to be readable by something other than this application — an
 * accountant, a tax office, a spreadsheet, or whatever replaces this software
 * one day. A ledger nobody can extract from is a ledger held hostage, and a
 * fleet that cannot leave has not really chosen to stay.
 *
 * Every amount goes out twice: as the integer minor units that are actually
 * stored, and as an exact decimal in the currency's own notation, with the
 * currency named in its own column. A single column of bare numbers would
 * leave the reader guessing whether 6000 meant six thousand francs or sixty
 * euros, and that guess is how a figure ends up wrong somewhere else. A
 * partner's transfer in another currency goes out in that currency's minor
 * units, beside its code and its exponent: 7700 in EUR at exponent 2 is 77.00.
 *
 * Voided rows are included, marked. Leaving them out would produce an export
 * that cannot be reconciled against the journal, which shows both the mistake
 * and its correction.
 *
 * Pages are streamed, so no export ever has to sit in memory as one string.
 * The datasets that grow with every working day — the journal, takings and
 * expenses — are still cut at a year per file, the longest period a report
 * screen shows. The others (contributions, debts, repayments, sales, payouts)
 * are a few rows a month and are read over the whole history when asked: the
 * capital and debts screens show everything since the start, and an export of
 * them cut silently at a year would disagree with the screen it came from.
 */

/**
 * Every dataset the books export as, in the order the export screen offers
 * them. This list is the declaration: `Dataset` is read off it, and `WRITERS`
 * must hold one writer per name, so a ninth dataset is added here and the
 * compiler finds the rest.
 */
export const DATASETS = [
  "journal",
  "revenues",
  "expenses",
  "contributions",
  "debts",
  "repayments",
  "sales",
  "payouts",
] as const;

export type Dataset = (typeof DATASETS)[number];

/** Rows fetched per database round-trip while building a CSV. */
const EXPORT_PAGE_SIZE = 2_000;

export interface ExportOptions {
  /** Rows per database round-trip. Tests make it small to cross page boundaries. */
  readonly pageSize?: number;
  /**
   * The expenses of one category or one motorcycle only — the list filtered on
   * the expenses screen. Ignored by every other dataset.
   */
  readonly expenses?: ExpenseScope;
}

export function isDataset(value: string): value is Dataset {
  // `includes` narrows its argument to the union, so a `string` needs the
  // widening cast — which is the whole reason this function exists.
  return (DATASETS as readonly string[]).includes(value);
}

/**
 * A request put right: an inverted range becomes the one day it ends on. The
 * file is streamed page by page, so a long period is no more than a longer
 * download, and a file holds the period the screen that offered it showed.
 */
export function clampExportRange(from: BusinessDay, to: BusinessDay): ExportRange {
  return from > to ? { from: to, to } : { from, to };
}

/** What the downloaded file is called: the dataset and the period it covers. */
export function csvFileName(dataset: Dataset, range: ExportRange): string {
  return `mytaximanager-${dataset}-${range.from}-${range.to}.csv`;
}

/**
 * Yields CSV text page by page so the HTTP response can start before the
 * last database page has been read.
 *
 * The first chunk is the byte-order mark and the header; every chunk after it
 * is whole rows, each ended by CRLF.
 */
export async function* streamCsv(
  dataset: Dataset,
  from: BusinessDay,
  to: BusinessDay,
  options: ExportOptions = {},
): AsyncGenerator<string> {
  const range = clampExportRange(from, to);
  yield* WRITERS[dataset](range, options.pageSize ?? EXPORT_PAGE_SIZE, options);
}

const WRITERS: Readonly<Record<Dataset, CsvWriter<ExportOptions>>> = {
  journal,
  revenues,
  expenses,
  contributions,
  debts,
  repayments,
  sales,
  payouts,
};
