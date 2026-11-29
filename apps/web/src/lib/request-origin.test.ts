import { describe, expect, it } from "vitest";
import { isJsonContentType, isStateChanging, judgeRequestOrigin } from "./request-origin";

/**
 * The cross-site guard in front of every state-changing route handler.
 *
 * Each case is a request a browser really sends: the application's own fetch,
 * another site's form or fetch, a sandboxed frame, a client that is not a
 * browser at all.
 */

const APP_URL = "https://fleet.example.com";

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe("isStateChanging", () => {
  it("leaves reads alone and guards everything else", () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(isStateChanging(method)).toBe(false);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
      expect(isStateChanging(method)).toBe(true);
    }
  });
});

describe("judgeRequestOrigin", () => {
  it("lets the application's own fetch through", () => {
    expect(
      judgeRequestOrigin(
        headers({
          origin: APP_URL,
          host: "fleet.example.com",
          "sec-fetch-site": "same-origin",
        }),
        APP_URL,
      ),
    ).toEqual({ allowed: true });
  });

  it("matches the host the request was addressed to behind a proxy", () => {
    expect(
      judgeRequestOrigin(
        headers({
          origin: "https://fleet.example.com",
          host: "app:3000",
          "x-forwarded-host": "fleet.example.com",
        }),
        undefined,
      ),
    ).toEqual({ allowed: true });
  });

  it("matches APP_URL when the proxy rewrites the host", () => {
    expect(judgeRequestOrigin(headers({ origin: APP_URL, host: "app:3000" }), APP_URL)).toEqual({
      allowed: true,
    });
  });

  it("matches a development server on its port", () => {
    expect(
      judgeRequestOrigin(
        headers({ origin: "http://127.0.0.1:3011", host: "127.0.0.1:3011" }),
        "http://127.0.0.1:3011",
      ),
    ).toEqual({ allowed: true });
  });

  it("refuses another site's request, whatever it claims about the host", () => {
    expect(
      judgeRequestOrigin(
        headers({ origin: "https://attacker.example.net", host: "fleet.example.com" }),
        APP_URL,
      ),
    ).toEqual({ allowed: false, reason: "foreign-origin" });
  });

  it("refuses a look-alike host that merely starts with the application's", () => {
    expect(
      judgeRequestOrigin(
        headers({
          origin: "https://fleet.example.com.attacker.example.net",
          host: "fleet.example.com",
        }),
        APP_URL,
      ),
    ).toEqual({ allowed: false, reason: "foreign-origin" });
  });

  it("refuses by Sec-Fetch-Site even when Origin was stripped", () => {
    expect(
      judgeRequestOrigin(
        headers({ host: "fleet.example.com", "sec-fetch-site": "cross-site" }),
        APP_URL,
      ),
    ).toEqual({ allowed: false, reason: "cross-site" });
  });

  it("refuses a sibling host such as the object store's", () => {
    expect(
      judgeRequestOrigin(
        headers({
          origin: "https://files.example.com",
          host: "fleet.example.com",
          "sec-fetch-site": "same-site",
        }),
        APP_URL,
      ),
    ).toEqual({ allowed: false, reason: "cross-site" });
  });

  it("refuses an opaque origin, such as a sandboxed frame's", () => {
    expect(
      judgeRequestOrigin(headers({ origin: "null", host: "fleet.example.com" }), APP_URL),
    ).toEqual({ allowed: false, reason: "opaque-origin" });
  });

  it("refuses an origin that is not a URL", () => {
    expect(
      judgeRequestOrigin(
        headers({ origin: "fleet.example.com", host: "fleet.example.com" }),
        APP_URL,
      ),
    ).toEqual({ allowed: false, reason: "foreign-origin" });
  });

  it("refuses a request that sends neither header, which no page of this application sends", () => {
    expect(judgeRequestOrigin(headers({ host: "fleet.example.com" }), APP_URL)).toEqual({
      allowed: false,
      reason: "no-origin",
    });
  });

  it("lets through a same-origin request whose Origin was left out", () => {
    for (const site of ["same-origin", "none"]) {
      expect(
        judgeRequestOrigin(headers({ host: "fleet.example.com", "sec-fetch-site": site }), APP_URL),
      ).toEqual({ allowed: true });
    }
  });

  it("lets through an Origin that names the application, without Sec-Fetch-Site", () => {
    // A plain-http origin other than localhost is not a secure context, and a
    // browser sends it no Sec-Fetch-* headers; it still sends Origin on a POST.
    expect(
      judgeRequestOrigin(headers({ origin: APP_URL, host: "fleet.example.com" }), APP_URL),
    ).toEqual({ allowed: true });
  });
});

describe("isJsonContentType", () => {
  it("accepts JSON with or without parameters, in any case", () => {
    expect(isJsonContentType("application/json")).toBe(true);
    expect(isJsonContentType("Application/JSON; charset=utf-8")).toBe(true);
  });

  it("refuses the types a cross-site form may send without a preflight", () => {
    expect(isJsonContentType("text/plain")).toBe(false);
    expect(isJsonContentType("application/x-www-form-urlencoded")).toBe(false);
    expect(isJsonContentType("multipart/form-data; boundary=x")).toBe(false);
    expect(isJsonContentType("application/jsonp")).toBe(false);
    expect(isJsonContentType(null)).toBe(false);
  });
});
