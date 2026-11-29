import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";
import {
  type ReceivedBody,
  interpretAttachmentFailure,
  interpretSubmitResponse,
  readBody,
} from "@mtm/domain/offline/outcome";

/**
 * The proxy as a request meets it: the cross-site guard in front of `/api/*`,
 * and the policy header on everything else.
 */

function request(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`https://fleet.example.com${path}`, {
    method: init.method ?? "GET",
    headers: { host: "fleet.example.com", ...init.headers },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("proxy", () => {
  it("refuses another site's POST with a body no device reads as a verdict", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const response = proxy(
      request("/api/sync", {
        method: "POST",
        headers: { origin: "https://attacker.example.net", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(response.status).toBe(403);

    // Read exactly as a device reads it. The body carries neither `code` nor
    // `messageKey`, so both readers take it for something in between rather
    // than this application refusing the entry: a day's takings and a
    // photograph each stay on the phone. A body like `forbidden()`'s would
    // settle them.
    const body = await readBody<ReceivedBody>(response);
    expect(body).toEqual({ refused: "origin" });
    expect(interpretSubmitResponse(403, body, "11111111-1111-4111-8111-111111111111")).toEqual({
      status: "queued",
    });
    expect(interpretAttachmentFailure(403, body)).toEqual({ kind: "retry" });
  });

  it("guards every state-changing method, push included", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [path, method] of [
      ["/api/push", "POST"],
      ["/api/push", "DELETE"],
      ["/api/attachments/44444444-4444-4444-8444-444444444444", "DELETE"],
    ] as const) {
      const response = proxy(
        request(path, { method, headers: { origin: "https://attacker.example.net" } }),
      );
      expect(response.status).toBe(403);
    }
  });

  it("lets the application's own POST through", () => {
    const response = proxy(
      request("/api/sync", {
        method: "POST",
        headers: { origin: "https://fleet.example.com", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("refuses a write that names no origin at all, as a client that is not a page would send", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const [path, method] of [
      ["/api/sync", "POST"],
      ["/api/attachments", "POST"],
      ["/api/push", "DELETE"],
      ["/api/page-view", "POST"],
    ] as const) {
      expect(proxy(request(path, { method })).status, `${method} ${path}`).toBe(403);
    }
  });

  it("leaves the health checks open to a probe that sends no origin", () => {
    for (const path of ["/api/health", "/api/health/live"]) {
      for (const method of ["GET", "HEAD"]) {
        expect(proxy(request(path, { method })).headers.get("x-middleware-next")).toBe("1");
      }
    }
  });

  it("does not guard reads, which change nothing", () => {
    const response = proxy(
      request("/api/export/journal", { headers: { "sec-fetch-site": "cross-site" } }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("puts a policy with a fresh nonce on each page, and hands Next the same nonce", () => {
    const first = proxy(request("/today"));
    const second = proxy(request("/today"));
    const policy = first.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'self'");

    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    expect(second.headers.get("content-security-policy")).not.toContain(`'nonce-${nonce}'`);

    // The request Next renders from carries the same policy: that is where it
    // reads the nonce to put on its scripts.
    expect(first.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    expect(first.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
  });
});
