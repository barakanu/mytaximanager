import {
  type BusinessDay,
  type CsvValue,
  type OperatingTerms,
  UTF8_BOM,
  businessDayOf,
  csvRow,
} from "@mtm/domain";
import { dayRange } from "../../shared/day-window";
import { keysetPages, sortKey, strictlyAfter } from "../../shared/keyset";
import { operatingTerms } from "../../shared/terms";

/**
 * How a dataset becomes a file: a definition — columns, one page read, one
 * row — and one writer that streams any of them through the keyset reader,
 * so no export ever sits in memory as one string.
 */

/** The days one export covers, both ends included. */
export interface ExportRange {
  readonly from: BusinessDay;
  readonly to: BusinessDay;
}

/** Windows line endings, which is what RFC 4180 says and Excel wants. */
const ROW_SEPARATOR = "\r\n";

interface RowContext {
  readonly terms: OperatingTerms;
  readonly range: ExportRange;
}

/**
 * One exportable dataset: its columns, how to read one page of its records in
 * a total order, and the CSV row each record becomes.
 */
interface CsvDataset<Row, Options> {
  readonly columns: readonly string[];
  /** Records strictly after `last`, in the order the pages resume from. */
  page(
    range: ExportRange,
    last: Row | null,
    take: number,
    options: Options,
  ): Promise<readonly Row[]>;
  /** The record's cells, or null for a record the period does not include. */
  row(record: Row, context: RowContext): readonly CsvValue[] | null;
}

/** Streams one dataset: the byte-order mark and the header, then whole rows a page at a time. */
export type CsvWriter<Options = object> = (
  range: ExportRange,
  pageSize: number,
  options: Options,
) => AsyncGenerator<string>;

export function csvDataset<Row, Options = object>(
  dataset: CsvDataset<Row, Options>,
): CsvWriter<Options> {
  return async function* write(range, pageSize, options) {
    const context: RowContext = { terms: await operatingTerms(), range };
    yield UTF8_BOM + csvRow(dataset.columns) + ROW_SEPARATOR;

    const pages = keysetPages<Row>(pageSize, (last, take) =>
      dataset.page(range, last, take, options),
    );
    for await (const page of pages) {
      const lines: string[] = [];
      for (const record of page) {
        const cells = dataset.row(record, context);
        if (cells) lines.push(csvRow(cells) + ROW_SEPARATOR);
      }
      if (lines.length > 0) yield lines.join("");
    }
  };
}

/**
 * An export's period, as a day column's bounds.
 *
 * Both ends are required here, unlike a list's window: an export is always of
 * a period somebody named. The conversion itself is `dayRange`, so an export
 * and a screen can never disagree about which days a period covers.
 */
export function dateRange({ from, to }: ExportRange) {
  return dayRange(from, to);
}

/**
 * Past the last record read, in the order most records are exported in: the
 * day, then when the record was written, then its identifier.
 */
export function afterRecorded<const DayField extends "date" | "contractedOn">(
  dayField: DayField,
  last: Record<DayField, Date> & { readonly createdAt: Date; readonly id: string },
) {
  return strictlyAfter([
    sortKey(dayField, last[dayField]),
    sortKey("createdAt", last.createdAt),
    sortKey("id", last.id),
  ]);
}

/** The day an instant fell on in the fleet's calendar, or empty for none. */
export function dayOf(instant: Date | null, terms: OperatingTerms): string {
  return instant ? businessDayOf(instant, terms.timeZone) : "";
}
