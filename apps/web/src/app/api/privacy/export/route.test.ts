import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notFound } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { GET } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/privacy/export`: one person's data, to that person or the manager.
 *
 * The export is a file of identifiers and sessions. What is under test is the
 * handler's decision about who gets whose — a partner asking for somebody
 * else's package is the case that must never produce a file.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  exportPersonalData: vi.fn(),
  recordExport: vi.fn(),
}));

const PARTNER_ID = signedIn("PARTNER").id;
const OTHER_ID = "33333333-3333-4333-8333-333333333333";

function exportOf(query: string) {
  return GET(new Request(`http://127.0.0.1/api/privacy/export?${query}`));
}

beforeEach(() => {
  vi.mocked(services.exportPersonalData).mockResolvedValue({
    fileName: "personal-data.json",
    content: "{}",
  } as never);
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("who may export whose data", () => {
  it("answers no session 401 with the application's body", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(null);
    const response = await exportOf("kind=user&id=self");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      code: "NON_AUTHENTICATED",
      messageKey: "errors.NON_AUTHENTICATED",
    });
    expect(services.exportPersonalData).not.toHaveBeenCalled();
  });

  it("gives a partner their own package, by `self` or by their own id", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));

    for (const id of ["self", PARTNER_ID]) {
      const response = await exportOf(`kind=user&id=${id}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toContain("attachment");
    }
    // The service is told who asks, and refuses the wrong actor itself too.
    const partner = expect.objectContaining({ id: PARTNER_ID, role: "PARTNER" });
    expect(vi.mocked(services.exportPersonalData).mock.calls).toEqual([
      ["user", PARTNER_ID, partner],
      ["user", PARTNER_ID, partner],
    ]);
  });

  it("refuses a partner anybody else's package, account or driver", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));

    for (const query of [`kind=user&id=${OTHER_ID}`, `kind=driver&id=${OTHER_ID}`]) {
      const response = await exportOf(query);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        code: "NOT_AUTHORISED",
        messageKey: "errors.NOT_AUTHORISED",
      });
    }
    expect(services.exportPersonalData).not.toHaveBeenCalled();
  });

  it("lets the manager export any account or driver", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));

    expect((await exportOf(`kind=user&id=${OTHER_ID}`)).status).toBe(200);
    expect((await exportOf(`kind=driver&id=${OTHER_ID}`)).status).toBe(200);
  });
});

describe("what a request must look like", () => {
  beforeEach(() => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));
  });

  it("refuses an id that is not a UUID before the database sees it", async () => {
    for (const query of ["kind=user&id=not-a-uuid", "kind=driver&id=self", "kind=user"]) {
      const response = await exportOf(query);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        code: "INVALID_INPUT",
        messageKey: "errors.INVALID_INPUT",
      });
    }
    expect(services.exportPersonalData).not.toHaveBeenCalled();
  });

  it("refuses an unknown kind", async () => {
    expect((await exportOf(`kind=vehicle&id=${OTHER_ID}`)).status).toBe(422);
  });

  it("passes a service's not-found through as a 404 with its key", async () => {
    vi.mocked(services.exportPersonalData).mockRejectedValue(notFound("settings.account"));
    const response = await exportOf(`kind=user&id=${OTHER_ID}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: "NOT_FOUND",
      messageKey: "errors.NOT_FOUND",
      params: { what: "settings.account" },
    });
  });

  it("answers an unexpected failure 500 without its message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(services.exportPersonalData).mockRejectedValue(new Error("password=hunter2"));
    const response = await exportOf(`kind=user&id=${OTHER_ID}`);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("hunter2");
  });
});
