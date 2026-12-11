import { afterEach, describe, expect, it, vi } from "vitest";
import { readiness } from "@mtm/services";
import { GET } from "./route";

/**
 * `/api/health`: readiness, read by Docker and by a monitor, open to anyone.
 *
 * The body says whether the database answers and, only when there are some,
 * how many object deletions are stuck — never which dependency is which.
 */

vi.mock("@mtm/services", () => ({ readiness: vi.fn() }));

type Readiness = Awaited<ReturnType<typeof readiness>>;

const checks = (overrides: Partial<Readiness>): Readiness => ({
  ok: true,
  database: true,
  storage: true,
  stuckObjectDeletions: 0,
  ...overrides,
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("GET /api/health", () => {
  it("answers 200 while the database answers, and is never cached", async () => {
    vi.mocked(readiness).mockResolvedValue(checks({}));
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers 503 once it does not, so traffic goes elsewhere", async () => {
    vi.mocked(readiness).mockResolvedValue(checks({ ok: false, database: false }));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("names stuck deletions without failing, and says so when nobody could count them", async () => {
    vi.mocked(readiness).mockResolvedValue(checks({ stuckObjectDeletions: 3 }));
    const stuck = await GET();
    expect(stuck.status).toBe(200);
    expect(await stuck.json()).toEqual({ ok: true, stuckObjectDeletions: 3 });

    vi.mocked(readiness).mockResolvedValue(checks({ stuckObjectDeletions: null }));
    expect(await (await GET()).json()).toEqual({ ok: true, stuckObjectDeletions: "unknown" });
  });
});
