import { NextResponse } from "next/server";
import { UTF8_BOM } from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import { type BusinessDay, toBusinessDay } from "@mtm/domain";
import { log } from "@mtm/platform/observability";
import {
  calendarBounds,
  clampExportRange,
  csvFileName,
  isDataset,
  recordExport,
  streamCsv,
} from "@mtm/services";
import { apiError, authenticate, errorResponse } from "@/lib/api-response";
import { readExpenseScope } from "@/lib/expense-scope";

/**
 * The books, as a file.
 *
 * Open to anyone signed in, manager or partner: partners already read every
 * figure on every screen, and an export they cannot take is a set of books they
 * have to take somebody's word for.
 *
 * Rows are streamed page by page so years of journal never have to sit in
 * memory as one giant string before the first byte leaves the process.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ dataset: string }> },
): Promise<Response> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;

  const { dataset } = await params;
  // No `what`: the dataset is a path segment, not a thing the catalogue names.
  if (!isDataset(dataset)) return apiError(404, "NOT_FOUND", "errors.NOT_FOUND");

  try {
    const url = new URL(request.url);
    const { today, start } = await calendarBounds();
    // From the activity's first day unless asked otherwise, and never before it.
    const requestedFrom = readDay(url.searchParams.get("from")) ?? start;
    const from = requestedFrom < start ? start : requestedFrom;
    const requestedTo = readDay(url.searchParams.get("to")) ?? today;
    const to = requestedTo > today ? today : requestedTo;
    const range = clampExportRange(from, to);
    const fileName = csvFileName(dataset, range);
    await recordExport(user, {
      entityType: "Screen",
      entityId: `export:${dataset}`,
      dataset,
      from: range.from,
      to: range.to,
    });

    const encoder = new TextEncoder();
    // The expenses screen's filters travel with its export link, so the file
    // holds the rows the list on screen does.
    const iterator = streamCsv(dataset, range.from, range.to, {
      expenses: readExpenseScope({
        category: url.searchParams.get("category"),
        motorcycle: url.searchParams.get("motorcycle"),
        q: url.searchParams.get("q"),
      }),
    });

    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        let next: IteratorResult<string>;
        try {
          next = await iterator.next();
        } catch (error) {
          // The status line has already gone out as 200. Erroring the stream
          // aborts the response, so the browser reports a failed download
          // rather than saving half a year of books as if it were all of it.
          log("error", "export.stream.failed", { dataset, error: errorName(error) });
          controller.error(error);
          return;
        }
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(next.value));
      },
      async cancel() {
        await iterator.return?.(undefined);
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "no-store",
        // Hint that the body starts with a BOM for Excel.
        "x-content-type-options": "nosniff",
        "x-mtm-bom": UTF8_BOM ? "1" : "0",
      },
    });
  } catch (error) {
    return errorResponse(error, "export.failed");
  }
}

function readDay(value: string | null): BusinessDay | null {
  if (!value) return null;
  try {
    return toBusinessDay(value);
  } catch {
    return null;
  }
}
