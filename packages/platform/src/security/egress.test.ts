import { describe, expect, it, vi } from "vitest";
import {
  EgressRefused,
  HIBP_PASSWORDS_HOST,
  assertAllowedOutboundUrl,
  guardedFetch,
  httpEgressAllowlist,
} from "./egress";

describe("assertAllowedOutboundUrl", () => {
  const allow = [HIBP_PASSWORDS_HOST, "hc.example"];

  it("accepts an https URL on the allowlist", () => {
    const url = assertAllowedOutboundUrl("https://api.pwnedpasswords.com/range/ABCDE", allow);
    expect(url.hostname).toBe(HIBP_PASSWORDS_HOST);
  });

  it("accepts http only on loopback when that host is allowlisted", () => {
    expect(assertAllowedOutboundUrl("http://127.0.0.1:8080/ping", ["127.0.0.1"]).href).toContain(
      "127.0.0.1",
    );
  });

  it("accepts http to a host the operator named for it, and to no other", () => {
    expect(
      assertAllowedOutboundUrl("http://monitor:8000/ping/abc", ["monitor"], ["monitor"]).hostname,
    ).toBe("monitor");
    expect(() =>
      assertAllowedOutboundUrl("http://hc.example/ping/abc", allow, ["monitor"]),
    ).toThrow(EgressRefused);
    expect(() => assertAllowedOutboundUrl("http://evil.example/", allow, ["evil.example"])).toThrow(
      EgressRefused,
    );
  });

  it.each([
    ["a relative path", "/range/ABCDE"],
    ["http to the open internet", "http://api.pwnedpasswords.com/range/x"],
    ["a host that is not listed", "https://evil.example/"],
    ["credentials in the URL", "https://user:secret@evil.example/"],
    ["a non-http scheme", "ftp://api.pwnedpasswords.com/"],
  ])("refuses %s", (_label, candidate) => {
    expect(() => assertAllowedOutboundUrl(candidate, allow)).toThrow(EgressRefused);
  });
});

describe("httpEgressAllowlist", () => {
  it("always names the HIBP host", () => {
    expect(httpEgressAllowlist()).toEqual([HIBP_PASSWORDS_HOST]);
  });

  it("adds operator hosts without inventing duplicates", () => {
    expect(
      httpEgressAllowlist(["hc.example", "API.pwnedpasswords.com", " ", "Mirror.Example"]),
    ).toEqual(["api.pwnedpasswords.com", "hc.example", "mirror.example"]);
  });
});

describe("guardedFetch", () => {
  it("fetches only after the URL clears the allowlist", async () => {
    const inner = vi.fn(async () => new Response("ok"));
    const fetchImpl = guardedFetch([HIBP_PASSWORDS_HOST], inner as unknown as typeof fetch);
    await fetchImpl("https://api.pwnedpasswords.com/range/ABCDE");
    expect(inner).toHaveBeenCalledOnce();
    expect(() => {
      void fetchImpl("https://evil.example/");
    }).toThrow(EgressRefused);
    expect(inner).toHaveBeenCalledOnce();
  });

  it("reaches an operator's plain-http host only when named for it", async () => {
    const inner = vi.fn(async () => new Response("ok"));
    const url = "http://monitor:8000/ping/abc";
    expect(() => {
      void guardedFetch(["monitor"], inner as unknown as typeof fetch)(url);
    }).toThrow(EgressRefused);
    await guardedFetch(["monitor"], inner as unknown as typeof fetch, ["monitor"])(url);
    expect(inner).toHaveBeenCalledOnce();
  });
});
