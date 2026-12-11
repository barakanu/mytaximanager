import { beforeEach, describe, expect, it, vi } from "vitest";
import * as services from "@mtm/services";
import { clearMfaPendingToken, readMfaPendingToken } from "@/lib/mfa-pending";
import { openSession } from "@/lib/session";
import { POST } from "./route";

/**
 * `/api/totp/assert`: the MFA-pending cookie's half of finishing sign-in with
 * a six-digit code. Session opening is faked; what is under test are the
 * handler's own refusals and the path that opens a session.
 */

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "127.0.0.1" }),
}));
vi.mock("@/lib/session", () => ({ openSession: vi.fn() }));
vi.mock("@/lib/mfa-pending", () => ({
  readMfaPendingToken: vi.fn(),
  clearMfaPendingToken: vi.fn(),
}));
vi.mock("@mtm/services", async (importOriginal) => ({
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  finishTotpAuthentication: vi.fn(),
  touchTrustedDeviceMfa: vi.fn(),
}));
vi.mock("@/lib/device", () => ({
  readDeviceToken: vi.fn(async () => "device-token"),
}));

const USER = "11111111-1111-4111-8111-111111111111";

function request(body: unknown, contentType = "application/json"): Request {
  return new Request("https://fleet.example.com/api/totp/assert", {
    method: "POST",
    headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(readMfaPendingToken).mockReset();
  vi.mocked(clearMfaPendingToken).mockReset();
  vi.mocked(openSession).mockReset();
  vi.mocked(services.finishTotpAuthentication).mockReset();
  vi.mocked(readMfaPendingToken).mockResolvedValue("pending-token");
});

describe("POST /api/totp/assert", () => {
  it("opens a session when the code is accepted", async () => {
    vi.mocked(services.finishTotpAuthentication).mockResolvedValue({
      ok: true,
      userId: USER,
      passwordHash: "digest",
      locale: "fr",
    });
    const response = await POST(request({ code: "123456" }));
    expect(response.status).toBe(200);
    expect(openSession).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ expectedPasswordHash: "digest" }),
    );
    expect(clearMfaPendingToken).toHaveBeenCalled();
  });

  it("answers 401 when there is no MFA-pending cookie", async () => {
    vi.mocked(readMfaPendingToken).mockResolvedValue(null);
    const response = await POST(request({ code: "123456" }));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ errorKey: "auth.mfa.pendingExpired" });
    expect(services.finishTotpAuthentication).not.toHaveBeenCalled();
  });

  it("refuses a body that is not a six-digit code", async () => {
    const response = await POST(request({ code: "12" }));
    expect(response.status).toBe(422);
    expect(services.finishTotpAuthentication).not.toHaveBeenCalled();
  });

  it("passes through a wrong-code refusal without opening a session", async () => {
    vi.mocked(services.finishTotpAuthentication).mockResolvedValue({
      ok: false,
      messageKey: "auth.invalidCredentials",
    });
    const response = await POST(request({ code: "000000" }));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ errorKey: "auth.invalidCredentials" });
    expect(openSession).not.toHaveBeenCalled();
  });

  it("answers an unexpected throw as an internal refusal", async () => {
    vi.mocked(services.finishTotpAuthentication).mockRejectedValue(new Error("boom"));
    const response = await POST(request({ code: "123456" }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ messageKey: "errors.INTERNAL" });
  });
});
