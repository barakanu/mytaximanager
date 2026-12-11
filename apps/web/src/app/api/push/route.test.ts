import { beforeEach, describe, expect, it, vi } from "vitest";
import { conflict } from "@mtm/domain/errors";
import * as services from "@mtm/services";
import { readCurrentUser } from "@/lib/session";
import { DELETE, POST } from "./route";
import { signedIn } from "@/test/accounts";

/**
 * `/api/push`: which subscriptions a session may register or remove.
 *
 * The services and the session are replaced at their boundary; what is under
 * test is the handler's own refusals — an endpoint that
 * is not a push service, a body a plain form could send — and the answer the
 * toggle reads. A page on another site is refused before this, in `proxy.ts`.
 */

vi.mock("@/lib/session", () => ({ readCurrentUser: vi.fn() }));
vi.mock("@mtm/services", async (importOriginal) => ({
  // The real mapper: what a refusal is answered with is the point of these tests.
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  publicVapidKey: vi.fn(() => "public-key"),
  savePushSubscription: vi.fn(),
  removePushSubscription: vi.fn(),
}));

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-token";
const HOST = "fleet.example.com";

function request(
  method: "POST" | "DELETE",
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`https://${HOST}/api/push`, {
    method,
    headers: {
      host: HOST,
      origin: `https://${HOST}`,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const subscription = { endpoint: ENDPOINT, keys: { p256dh: "p256dh", auth: "auth" } };

beforeEach(() => {
  vi.mocked(readCurrentUser).mockReset();
  vi.mocked(readCurrentUser).mockResolvedValue(signedIn("MANAGER"));
  vi.mocked(services.savePushSubscription).mockReset();
  vi.mocked(services.removePushSubscription).mockReset();
});

describe("POST /api/push", () => {
  it("registers a push service's endpoint for the session's account", async () => {
    const response = await POST(request("POST", subscription));
    expect(response.status).toBe(200);
    expect(services.savePushSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ id: "11111111-1111-4111-8111-111111111111" }),
      { endpoint: ENDPOINT, p256dh: "p256dh", auth: "auth" },
    );
  });

  it("refuses an endpoint that is not a push service's", async () => {
    for (const endpoint of ["https://push.example.com/x", "http://fcm.googleapis.com/fcm/send/x"]) {
      const response = await POST(request("POST", { ...subscription, endpoint }));
      expect(response.status).toBe(422);
    }
    expect(services.savePushSubscription).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON, which a plain form could send", async () => {
    const response = await POST(
      request("POST", subscription, { "content-type": "application/x-www-form-urlencoded" }),
    );
    expect(response.status).toBe(415);
  });

  it("answers 401 before it looks at the body", async () => {
    // Session, then input: a caller that has not said who it is learns
    // nothing about which bodies this handler would have accepted.
    vi.mocked(readCurrentUser).mockResolvedValue(
      null as Awaited<ReturnType<typeof readCurrentUser>>,
    );
    const response = await POST(
      request("POST", subscription, { "content-type": "application/x-www-form-urlencoded" }),
    );
    expect(response.status).toBe(401);
  });

  it("answers an endpoint already another account's with the application's own refusal", async () => {
    vi.mocked(services.savePushSubscription).mockRejectedValue(
      conflict("settings.pushEndpointTaken", "taken"),
    );
    const response = await POST(request("POST", subscription));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ messageKey: "settings.pushEndpointTaken" });
  });
});

describe("DELETE /api/push", () => {
  it("removes the session's own endpoint", async () => {
    expect((await DELETE(request("DELETE", { endpoint: ENDPOINT }))).status).toBe(200);
    expect(services.removePushSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ id: "11111111-1111-4111-8111-111111111111" }),
      ENDPOINT,
    );
  });
});
