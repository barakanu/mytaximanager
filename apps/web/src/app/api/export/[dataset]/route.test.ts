import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BusinessDay, toBusinessDay } from "@mtm/domain";
import { notAuthorised } from "@mtm/domain/errors";
import type * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { signedIn } from "@/test/accounts";
import { GET } from "./route";

/**
 * `/api/export/[dataset]`: the books, as a file, for anyone signed in.
 *
 * The rules that decide what a file holds are the services' own and run for
 * real here — which datasets exist, how far one may reach, what the file is
 * called; the rows themselves come from a fake stream, so what the handler
 * does with a range, a filter and a failure is what is under test.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => {
  const actual = await importOriginal<typeof services>();
  return {
    clampExportRange: actual.clampExportRange,
    csvFileName: actual.csvFileName,
    describeFailure: actual.describeFailure,
    isDataset: actual.isDataset,
    recordExport: vi.fn(),
    calendarBounds: vi.fn(),
    streamCsv: vi.fn(),
  };
});

const fakes = (await import("@mtm/services")) as unknown as {
  calendarBounds: ReturnType<typeof vi.fn>;
  streamCsv: ReturnType<typeof vi.fn>;
};

const TODAY = toBusinessDay("2026-09-26");
const START = toBusinessDay("2025-01-06");
const MOTORCYCLE = "55555555-5555-4555-8555-555555555555";

async function* rows(...chunks: string[]): AsyncGenerator<string> {
  for (const chunk of chunks) yield chunk;
}

function download(dataset: string, query = "") {
  return GET(new Request(`http://127.0.0.1/api/export/${dataset}${query ? `?${query}` : ""}`), {
    params: Promise.resolve({ dataset }),
  });
}

/** The range and the options the rows were asked for. */
function asked(): { from: BusinessDay; to: BusinessDay; options: unknown } {
  const [, from, to, options] = fakes.streamCsv.mock.calls[0] ?? [];
  return { from, to, options };
}

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));
  fakes.calendarBounds.mockResolvedValue({ start: START, today: TODAY });
  fakes.streamCsv.mockImplementation(() => rows("\uFEFFdate,amount\r\n", "2026-09-20,6000\r\n"));
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("who may take the books away", () => {
  it("refuses nobody signed in, before reading anything", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await download("journal");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
    expect(fakes.streamCsv).not.toHaveBeenCalled();
  });

  it("gives a partner the same file a manager gets: the figures they already read", async () => {
    const managers = await (await download("journal")).text();
    const managerAsked = asked();
    vi.mocked(fakes.streamCsv).mockClear();
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));
    const response = await download("journal");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(managers);
    expect(asked()).toEqual(managerAsked);
  });
});

describe("the file", () => {
  it("is the dataset named, as CSV, never cached, named by its dataset and period", async () => {
    const response = await download("expenses", "from=2026-09-01&to=2026-09-20");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="mytaximanager-expenses-2026-09-01-2026-09-20.csv"',
    );
    // The bytes, not `text()`, which drops the byte-order mark Excel needs.
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe("date,amount\r\n2026-09-20,6000\r\n");
    expect(fakes.streamCsv.mock.calls[0]?.[0]).toBe("expenses");
  });

  it("answers a dataset that does not exist 404, and reads nothing", async () => {
    const response = await download("salaries");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "NOT_FOUND", messageKey: "errors.NOT_FOUND" });
    expect(fakes.streamCsv).not.toHaveBeenCalled();
  });
});

describe("the range", () => {
  it("runs from the activity's first day to today when none is asked", async () => {
    await download("contributions");
    expect(asked()).toMatchObject({ from: START, to: TODAY });
  });

  it("stops at the fleet's today, whatever end is asked", async () => {
    await download("contributions", "from=2026-09-01&to=2027-01-01");
    expect(asked()).toMatchObject({ from: "2026-09-01", to: TODAY });
  });

  it("puts a start after the end back at the end, and ignores a day that is not one", async () => {
    await download("contributions", "from=2026-09-25&to=2026-09-10");
    expect(asked()).toMatchObject({ from: "2026-09-10", to: "2026-09-10" });
    vi.mocked(fakes.streamCsv).mockClear();
    await download("contributions", "from=yesterday&to=2026-02-30");
    expect(asked()).toMatchObject({ from: START, to: TODAY });
  });

  it("never starts before the activity, and reads every dataset whole from there", async () => {
    const journal = await download("journal", "from=2020-01-01");
    expect(asked()).toMatchObject({ from: START, to: TODAY });
    expect(journal.headers.get("content-disposition")).toContain("journal-2025-01-06-2026-09-26");

    vi.mocked(fakes.streamCsv).mockClear();
    await download("debts", "from=2020-01-01");
    expect(asked()).toMatchObject({ from: START, to: TODAY });
  });
});

describe("the expenses screen's filters", () => {
  it("travel with its export, so the file holds the rows the screen does", async () => {
    await download("expenses", `category=REPAIR&motorcycle=${MOTORCYCLE}&q=brake%20pads`);
    expect(asked().options).toEqual({
      expenses: { category: "REPAIR", motorcycleId: MOTORCYCLE, q: "brake pads" },
    });
  });

  it("ask for the general costs by name, and drop what is not a filter", async () => {
    await download("expenses", "category=SALARIES&motorcycle=general");
    expect(asked().options).toEqual({ expenses: { motorcycleId: null } });
  });
});

describe("a failure", () => {
  it("before the first byte is answered as the application's own error", async () => {
    fakes.calendarBounds.mockRejectedValue(notAuthorised());
    const response = await download("journal");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "NOT_AUTHORISED",
      messageKey: "errors.NOT_AUTHORISED",
    });
  });

  it("after it aborts the download, rather than saving half the books as all of them", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakes.streamCsv.mockImplementation(async function* () {
      yield "\uFEFFdate,amount\r\n";
      throw new TypeError("connection reset");
    });
    const response = await download("journal");
    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow("connection reset");
    const line = JSON.parse(String(logged.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({
      event: "export.stream.failed",
      dataset: "journal",
      error: "TypeError",
    });
  });
});
