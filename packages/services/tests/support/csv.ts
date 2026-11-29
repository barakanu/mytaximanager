import { UTF8_BOM, type BusinessDay } from "@mtm/domain";
import { type Dataset, type ExportOptions, streamCsv } from "../../src/reporting/export";

/**
 * An export, read the way the download route reads it: every chunk of the
 * stream, in order, joined into the file a browser would save.
 */
export async function readCsv(
  dataset: Dataset,
  from: BusinessDay,
  to: BusinessDay,
  options?: ExportOptions,
): Promise<string> {
  let content = "";
  for await (const chunk of streamCsv(dataset, from, to, options)) content += chunk;
  return content;
}

/** The lines of an export, header first, without the byte-order mark. */
export function csvLines(content: string): string[] {
  return content.replace(UTF8_BOM, "").trimEnd().split("\r\n");
}
