import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidInput } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { GET } from "./route";
import { toBusinessDay } from "@mtm/domain";
import { signedIn } from "@/test/accounts";

/** `/api/closing/preview`: the manager's look at a closing before it is final. */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  closingPreview: vi.fn(),
}));

const preview = (query: string) =>
  GET(new Request(`http://127.0.0.1/api/closing/preview?${query}`));

beforeEach(() => {
  vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("GET /api/closing/preview", () => {
  it("answers the manager with the service's preview, never cached", async () => {
    const body = {
      through: toBusinessDay("2026-09-10"),
      from: toBusinessDay("2026-09-01"),
      incompleteDayCount: 0,
      incompleteDays: [],
      balances: { cash: 1, maintenanceFund: 2, total: 3 },
      uncountedAccounts: ["CASH", "MAINTENANCE_FUND"] as const,
    };
    vi.mocked(services.closingPreview).mockResolvedValue(body);

    const response = await preview("through=2026-09-10");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(body);
    expect(services.closingPreview).toHaveBeenCalledWith(
      "2026-09-10",
      expect.objectContaining({ role: "MANAGER" }),
    );
  });

  it("refuses a partner, and nobody signed in", async () => {
    vi.mocked(readCurrentUser).mockResolvedValue(signedIn("PARTNER"));
    expect((await preview("through=2026-09-10")).status).toBe(403);

    vi.mocked(readCurrentUser).mockResolvedValue(null);
    expect((await preview("through=2026-09-10")).status).toBe(401);
    expect(services.closingPreview).not.toHaveBeenCalled();
  });

  it("refuses a date that is not one", async () => {
    for (const query of ["", "through=yesterday", "through=2026-02-30"]) {
      const response = await preview(query);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ messageKey: "validation.dateFormat" });
    }
  });

  it("passes the service's refusal through", async () => {
    vi.mocked(services.closingPreview).mockRejectedValue(
      invalidInput("closing.notOver", "not over", { day: toBusinessDay("2026-09-16") }),
    );
    const response = await preview("through=2026-09-16");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      messageKey: "closing.notOver",
      params: { day: toBusinessDay("2026-09-16") },
    });
  });
});
