/**
 * Comma-separated values, to RFC 4180.
 *
 * The books have to be readable by something other than this application: an
 * accountant, a tax office, a spreadsheet, or whatever replaces this software
 * one day. A ledger nobody can get their figures out of is a ledger held
 * hostage.
 *
 * Small enough to write here and be sure of. The alternative — a dependency —
 * would be a larger surface than the fifteen lines it replaces, for a format
 * whose entire specification is "quote it if it contains a comma, a quote or a
 * newline, and double any quote inside".
 *
 * Callers stream documents themselves (`UTF8_BOM` then `csvRow` + CRLF per
 * line): buffering a whole export here would undo that.
 */

/**
 * Byte-order mark.
 *
 * Excel reads a CSV as the machine's legacy code page unless one is present,
 * which turns every accented character in a French description into mojibake.
 * Everything else ignores it.
 */
export const UTF8_BOM = "﻿";

export type CsvValue = string | number | null | undefined;

/**
 * A cell a spreadsheet would run as a formula.
 *
 * Excel, LibreOffice and Sheets evaluate a cell that starts with `=`, `+`, `-`
 * or `@` (and some read a leading tab or carriage return the same way). A
 * supplier named `=HYPERLINK(…)` typed on a phone would then run on the
 * accountant's machine the day the books are opened. Plain numbers — a
 * negative amount is one — are left alone, or every outflow would stop being a
 * number.
 */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[-+]?\d+(?:\.\d+)?$/;

function csvField(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && FORMULA_TRIGGER.test(text) && !PLAIN_NUMBER.test(text)) {
    // A leading apostrophe is what every spreadsheet reads as "this is text".
    text = `'${text}`;
  }
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvRow(values: readonly CsvValue[]): string {
  return values.map(csvField).join(",");
}
