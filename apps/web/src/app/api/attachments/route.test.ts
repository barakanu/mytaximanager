import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conflict, notAuthorised } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { QUEUE_OWNER_HEADER } from "@mtm/domain/sync";
import { readCurrentUser } from "@/lib/session";
import { GET, POST } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/attachments`: asking to upload, confirming an upload, listing.
 *
 * The services are replaced at their boundary. Under test: who may ask, what a
 * body must be — JSON, said to be JSON — and that the service's refusal of a
 * confirmation for a record the reader may not document is what the device
 * reads.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  confirmUpload: vi.fn(),
  isStorageConfigured: vi.fn(),
  listAttachmentsFor: vi.fn(),
  requestUpload: vi.fn(),
}));

const MANAGER = signedIn("MANAGER");

const EXPENSE_ID = "55555555-5555-4555-8555-555555555555";
const MUTATION_ID = "66666666-6666-4666-8666-666666666666";

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1/api/attachments", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const ticket = { intent: "ticket", contentType: "image/jpeg", sizeBytes: 2048, day: "2026-09-10" };
const confirmation = {
  intent: "confirm",
  clientMutationId: MUTATION_ID,
  objectKey: `2026-09/2026-09-10/${MUTATION_ID}.jpg`,
  subject: { expenseId: EXPENSE_ID },
};

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(MANAGER);
  vi.mocked(services.isStorageConfigured).mockReturnValue(true);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("POST", () => {
  it("answers no session 401 with a message key", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await POST(post(ticket));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
  });

  it("issues a ticket for an accepted type and size, in the uploader's name", async () => {
    vi.mocked(services.requestUpload).mockResolvedValue({
      key: "k",
      url: "https://files.example.com/put",
      expiresInSeconds: 900,
    });
    const response = await POST(post(ticket));
    expect(response.status).toBe(200);
    expect(services.requestUpload).toHaveBeenCalledWith(
      { contentType: "image/jpeg", sizeBytes: 2048, day: "2026-09-10" },
      MANAGER,
      expect.any(Date),
    );
  });

  it("refuses a body that does not say it is JSON, and writes nothing", async () => {
    // `text/plain` is what a page on another site may post without asking.
    const response = await POST(
      post(JSON.stringify(ticket), { "content-type": "text/plain;charset=UTF-8" }),
    );
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      code: "INVALID_INPUT",
      messageKey: "errors.INVALID_INPUT",
    });
    expect(services.requestUpload).not.toHaveBeenCalled();
  });

  it("refuses a type outside the allowlist", async () => {
    const response = await POST(post({ ...ticket, contentType: "text/html" }));
    expect(response.status).toBe(422);
    expect(services.requestUpload).not.toHaveBeenCalled();
  });

  it("says storage is unavailable rather than failing obscurely", async () => {
    vi.mocked(services.isStorageConfigured).mockReturnValue(false);
    const response = await POST(post(ticket));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "CONFLICT",
      messageKey: "attachment.storageUnavailable",
    });
  });

  it("answers the service's refusal of a record this reader may not document with 403", async () => {
    vi.mocked(services.confirmUpload).mockRejectedValue(notAuthorised());
    const response = await POST(post(confirmation));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "NOT_AUTHORISED",
      messageKey: "errors.NOT_AUTHORISED",
    });
  });

  it("confirms in the uploader's name and passes a service refusal through", async () => {
    vi.mocked(services.confirmUpload).mockRejectedValue(
      conflict("attachment.uploadIncomplete", "no ticket"),
    );
    const response = await POST(post(confirmation));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "CONFLICT",
      messageKey: "attachment.uploadIncomplete",
    });
    const [request, actor] = vi.mocked(services.confirmUpload).mock.calls[0] ?? [];
    expect(request).toMatchObject({ objectKey: confirmation.objectKey });
    expect(actor).toBe(MANAGER);
  });

  it("refuses a request queued under another account", async () => {
    const response = await POST(post(ticket, { [QUEUE_OWNER_HEADER]: "someone-else" }));
    expect(response.status).toBe(409);
    expect(services.requestUpload).not.toHaveBeenCalled();
  });
});

describe("GET", () => {
  it("lists a subject's attachments through the service's ACL", async () => {
    vi.mocked(services.listAttachmentsFor).mockResolvedValue([]);
    const response = await GET(
      new Request(`http://127.0.0.1/api/attachments?expenseId=${EXPENSE_ID}`),
    );
    expect(response.status).toBe(200);
    expect(services.listAttachmentsFor).toHaveBeenCalledWith(
      { expenseId: EXPENSE_ID },
      MANAGER,
      100,
    );
  });

  it("knows a logbook note as a subject", async () => {
    vi.mocked(services.listAttachmentsFor).mockResolvedValue([]);
    const response = await GET(
      new Request(`http://127.0.0.1/api/attachments?logEntryId=${EXPENSE_ID}`),
    );
    expect(response.status).toBe(200);
    expect(services.listAttachmentsFor).toHaveBeenCalledWith(
      { logEntryId: EXPENSE_ID },
      MANAGER,
      100,
    );
  });

  it("refuses a subject that is not exactly one UUID", async () => {
    for (const query of ["", "expenseId=nope", `expenseId=${EXPENSE_ID}&driverId=${EXPENSE_ID}`]) {
      const response = await GET(new Request(`http://127.0.0.1/api/attachments?${query}`));
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        code: "INVALID_INPUT",
        messageKey: "errors.INVALID_INPUT",
      });
    }
  });

  it("answers no session 401 with a message key", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await GET(
      new Request(`http://127.0.0.1/api/attachments?expenseId=${EXPENSE_ID}`),
    );
    expect(await response.json()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
  });
});
