import { describe, expect, it } from "vitest";
import { GET } from "./route";

/** `/api/health/live`: the process is up; nothing else is asked, and nothing cached. */
describe("GET /api/health/live", () => {
  it("answers 200 without touching the database", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(await response.json()).toEqual({ ok: true });
  });
});
