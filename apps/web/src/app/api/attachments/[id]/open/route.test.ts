import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notAuthorised, notFound } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { GET } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/attachments/[id]/open`: the link an attachment opens through.
 *
 * The service decides who may see what; this holds the handler to asking it,
 * to sending the answer as a redirect a new tab can follow, to refusing an id
 * that is not an id before the database sees it, and to sending a reader with
 * no session to the sign-in screen rather than showing them a JSON body.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  viewUrl: vi.fn(),
}));

const ATTACHMENT_ID = "44444444-4444-4444-8444-444444444444";
const PARTNER = signedIn("PARTNER");

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (id = ATTACHMENT_ID) =>
  new Request(`http://127.0.0.1/api/attachments/${id}/open`, { method: "GET" });

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(PARTNER);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("GET", () => {
  it("redirects to the signed link the service mints, and forbids caching it", async () => {
    vi.mocked(services.viewUrl).mockResolvedValue("https://files.example.com/signed?X-Amz=1");
    const response = await GET(request(), context(ATTACHMENT_ID));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://files.example.com/signed?X-Amz=1");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(services.viewUrl).toHaveBeenCalledWith(ATTACHMENT_ID, PARTNER);
  });

  it("sends a reader with no session to sign in, on this application's own origin", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await GET(request(), context(ATTACHMENT_ID));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://127.0.0.1/sign-in");
    expect(services.viewUrl).not.toHaveBeenCalled();
  });

  it("refuses an id that is not a UUID with 422, not a database 500", async () => {
    const response = await GET(request("42"), context("42"));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      code: "INVALID_INPUT",
      messageKey: "errors.INVALID_INPUT",
    });
    expect(services.viewUrl).not.toHaveBeenCalled();
  });

  it("passes the service's refusal and not-found through", async () => {
    vi.mocked(services.viewUrl).mockRejectedValueOnce(notAuthorised());
    expect((await GET(request(), context(ATTACHMENT_ID))).status).toBe(403);

    vi.mocked(services.viewUrl).mockRejectedValueOnce(notFound("attachment.one"));
    const missing = await GET(request(), context(ATTACHMENT_ID));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ params: { what: "attachment.one" } });
  });

  it("answers an unexpected failure as JSON, not an HTML error page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(services.viewUrl).mockRejectedValue(new Error("store down"));
    const response = await GET(request(), context(ATTACHMENT_ID));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ code: "INTERNAL", messageKey: "errors.INTERNAL" });
  });
});
