import { afterEach, describe, expect, it, vi } from "vitest";
import { assertTotp, beginTotpSetup, confirmTotpEnrollment } from "./totp-client";

/**
 * The three fetch calls the settings panel and MFA screens make: success,
 * a keyed refusal, and a body that is not JSON.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("beginTotpSetup", () => {
  it("returns the secret and QR the enroll route sends", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          secretBase32: "MFRGGZDFMZTWQ2LK",
          qrSvg: "<svg />",
          otpauthUri: "otpauth://totp/Example:user?secret=MFRGGZDFMZTWQ2LK",
        }),
      ),
    );
    await expect(beginTotpSetup()).resolves.toEqual({
      ok: true,
      secretBase32: "MFRGGZDFMZTWQ2LK",
      qrSvg: "<svg />",
      otpauthUri: "otpauth://totp/Example:user?secret=MFRGGZDFMZTWQ2LK",
    });
  });

  it("surfaces the route's errorKey, or a fallback when the body is empty", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, { errorKey: "auth.x" })));
    await expect(beginTotpSetup()).resolves.toEqual({ ok: false, errorKey: "auth.x" });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    await expect(beginTotpSetup()).resolves.toEqual({
      ok: false,
      errorKey: "auth.totp.beginFailed",
    });
  });
});

describe("confirmTotpEnrollment", () => {
  it("posts the code and answers ok, or the route's refusal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(confirmTotpEnrollment("123456")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/totp/enroll/verify",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ code: "123456" }),
      }),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(422, { errorKey: "auth.totp.badCode" })),
    );
    await expect(confirmTotpEnrollment("000000")).resolves.toEqual({
      ok: false,
      errorKey: "auth.totp.badCode",
    });
  });
});

describe("assertTotp", () => {
  it("posts the code against the assert route", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, { ok: true })));
    await expect(assertTotp("654321")).resolves.toEqual({ ok: true });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
    await expect(assertTotp("654321")).resolves.toEqual({
      ok: false,
      errorKey: "auth.invalidCredentials",
    });
  });
});
