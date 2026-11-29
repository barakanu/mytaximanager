import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Observability from "@mtm/platform/observability";
import { trackEvent } from "@mtm/platform/observability";
import type * as Services from "@mtm/services";
import { recordPageView } from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { POST } from "./route";

/**
 * `/api/page-view`: who may count a view, and what the line says.
 *
 * The session is replaced at its boundary and the event at the package's; what
 * is under test is the handler's refusals and the screen it records — never an
 * address with a record's id in it.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: how a failed write is answered is part of the handler.
  describeFailure: (await importOriginal<typeof Services>()).describeFailure,
  recordPageView: vi.fn(),
}));
vi.mock("@mtm/platform/observability", async (importOriginal) => ({
  ...(await importOriginal<typeof Observability>()),
  trackEvent: vi.fn(),
}));

const HOST = "fleet.example.com";

function request(body: unknown, contentType = "application/json"): Request {
  return new Request(`https://${HOST}/api/page-view`, {
    method: "POST",
    headers: { host: HOST, origin: `https://${HOST}`, "content-type": contentType },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(trackEvent).mockReset();
  vi.mocked(recordPageView).mockReset();
  vi.mocked(readCurrentUser).mockReset();
  vi.mocked(readCurrentUser).mockResolvedValue({
    id: "11111111-1111-4111-8111-111111111111",
    role: "PARTNER",
  } as Awaited<ReturnType<typeof readCurrentUser>>);
});

describe("POST /api/page-view", () => {
  it("counts the screen a signed-in person arrived on", async () => {
    const response = await POST(request({ path: "/dashboard" }));
    expect(response.status).toBe(204);
    expect(trackEvent).toHaveBeenCalledWith("page.view", { path: "/dashboard" });
  });

  it("names the screen, never the record: an id is written [id]", async () => {
    const id = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    await POST(request({ path: `/fleet/${id}/papers`, query: "q=someone&from=2026-10-01" }));
    expect(trackEvent).toHaveBeenCalledWith("page.view", { path: "/fleet/[id]/papers" });
    expect(recordPageView).toHaveBeenCalledWith(
      expect.objectContaining({ id: "11111111-1111-4111-8111-111111111111" }),
      `/fleet/${id}/papers?from=2026-10-01`,
    );
  });

  it("records the view without a query it cannot keep, rather than refusing it", async () => {
    const response = await POST(
      request({ path: "/cashbook", query: `from=${"9".repeat(300)}&account=CASH` }),
    );
    expect(response.status).toBe(204);
    expect(trackEvent).toHaveBeenCalledWith("page.view", { path: "/cashbook" });
    expect(recordPageView).toHaveBeenCalledWith(expect.anything(), "/cashbook");

    await POST(request({ path: "/cashbook", query: `from=${"9".repeat(40)}&account=CASH` }));
    expect(recordPageView).toHaveBeenLastCalledWith(expect.anything(), "/cashbook?account=CASH");
  });

  it("records other dates on the same screen, and counts no new arrival for them", async () => {
    const response = await POST(
      request({ path: "/cashbook", query: "from=2026-10-01", sameScreen: true }),
    );
    expect(response.status).toBe(204);
    expect(trackEvent).not.toHaveBeenCalled();
    expect(recordPageView).toHaveBeenCalledWith(expect.anything(), "/cashbook?from=2026-10-01");

    // Anything but true is an arrival: a malformed flag loses neither record.
    await POST(request({ path: "/cashbook", sameScreen: "yes" }));
    expect(trackEvent).toHaveBeenCalledWith("page.view", { path: "/cashbook" });
  });

  it("answers a view the trail could not keep as a failure, not an unhandled error", async () => {
    vi.mocked(recordPageView).mockRejectedValueOnce(new Error("database unavailable"));
    const response = await POST(request({ path: "/dashboard" }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "INTERNAL" });
  });

  it("counts nothing for a caller with no session", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await POST(request({ path: "/dashboard" }));
    expect(response.status).toBe(401);
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("refuses what is not a path of this application, and records nothing of it", async () => {
    for (const path of ["dashboard", "/search?q=someone", "/drivers/Marie Curie", "/week/", 42]) {
      const response = await POST(request({ path }));
      expect(response.status, String(path)).toBe(422);
    }
    expect(trackEvent).not.toHaveBeenCalled();
    expect(recordPageView).not.toHaveBeenCalled();
  });

  it("refuses a body that does not say it is JSON", async () => {
    const response = await POST(request({ path: "/dashboard" }, "text/plain"));
    expect(response.status).toBe(415);
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
