import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notAuthorised, notFound } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { DELETE, GET } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/attachments/[id]`: opening and withdrawing one photograph.
 *
 * The services decide who may see what; these tests hold the handler to asking
 * them, to refusing an id that is not an id before the database sees it, and to
 * answering every refusal with the application's own body.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  removeAttachment: vi.fn(),
  viewUrl: vi.fn(),
}));

const ATTACHMENT_ID = "44444444-4444-4444-8444-444444444444";
const PARTNER = signedIn("PARTNER");

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (method: string) =>
  new Request(`http://127.0.0.1/api/attachments/${ATTACHMENT_ID}`, { method });

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(PARTNER);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("GET", () => {
  it("answers no session 401 with a message key", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await GET(request("GET"), context(ATTACHMENT_ID));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
  });

  it("returns a signed link for an attachment the service lets this reader see", async () => {
    vi.mocked(services.viewUrl).mockResolvedValue("https://files.example.com/signed");
    const response = await GET(request("GET"), context(ATTACHMENT_ID));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://files.example.com/signed" });
    expect(services.viewUrl).toHaveBeenCalledWith(ATTACHMENT_ID, PARTNER);
  });

  it("refuses an id that is not a UUID with 422, not a database 500", async () => {
    const response = await GET(request("GET"), context("../../etc/passwd"));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      code: "INVALID_INPUT",
      messageKey: "errors.INVALID_INPUT",
    });
    expect(services.viewUrl).not.toHaveBeenCalled();
  });

  it("passes the service's refusal and not-found through", async () => {
    vi.mocked(services.viewUrl).mockRejectedValueOnce(notAuthorised());
    expect((await GET(request("GET"), context(ATTACHMENT_ID))).status).toBe(403);

    vi.mocked(services.viewUrl).mockRejectedValueOnce(notFound("attachment.one"));
    const missing = await GET(request("GET"), context(ATTACHMENT_ID));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ params: { what: "attachment.one" } });
  });

  it("answers an unexpected failure as JSON, not an HTML error page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(services.viewUrl).mockRejectedValue(new Error("store down"));
    const response = await GET(request("GET"), context(ATTACHMENT_ID));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ code: "INTERNAL", messageKey: "errors.INTERNAL" });
  });
});

describe("DELETE", () => {
  it("asks the service to withdraw the attachment for this reader", async () => {
    const response = await DELETE(request("DELETE"), context(ATTACHMENT_ID));
    expect(response.status).toBe(200);
    expect(services.removeAttachment).toHaveBeenCalledWith(ATTACHMENT_ID, PARTNER);
  });

  it("answers the service's refusal with the application's 403", async () => {
    vi.mocked(services.removeAttachment).mockRejectedValueOnce(notAuthorised());
    const response = await DELETE(request("DELETE"), context(ATTACHMENT_ID));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "NOT_AUTHORISED",
      messageKey: "errors.NOT_AUTHORISED",
    });
  });

  it("refuses a malformed id before asking anything", async () => {
    const response = await DELETE(request("DELETE"), context("42"));
    expect(response.status).toBe(422);
    expect(services.removeAttachment).not.toHaveBeenCalled();
  });

  it("answers no session 401", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    expect((await DELETE(request("DELETE"), context(ATTACHMENT_ID))).status).toBe(401);
  });
});
