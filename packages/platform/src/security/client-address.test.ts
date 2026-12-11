import { describe, expect, it } from "vitest";
import { clientAddressFromForwardedFor, parseTrustedProxyHops } from "./client-address";

describe("parseTrustedProxyHops", () => {
  it("defaults to the one proxy both bundled setups have", () => {
    expect(parseTrustedProxyHops(undefined)).toBe(1);
    expect(parseTrustedProxyHops("")).toBe(1);
    expect(parseTrustedProxyHops("  ")).toBe(1);
  });

  it("reads a small whole number, zero included", () => {
    expect(parseTrustedProxyHops("0")).toBe(0);
    expect(parseTrustedProxyHops(" 2 ")).toBe(2);
    expect(parseTrustedProxyHops("10")).toBe(10);
  });

  it.each(["-1", "1.5", "two", "11", "1e1", "0x1"])("refuses %s rather than guessing", (value) => {
    expect(() => parseTrustedProxyHops(value)).toThrow(/TRUSTED_PROXY_HOPS/);
  });
});

describe("clientAddressFromForwardedFor", () => {
  it("takes the entry the one trusted proxy appended, not the one the client wrote", () => {
    // nginx `proxy_add_x_forwarded_for` keeps a forged header and appends.
    expect(clientAddressFromForwardedFor("6.6.6.6, 203.0.113.7", 1)).toBe("203.0.113.7");
    expect(clientAddressFromForwardedFor("1.1.1.1, 2.2.2.2, 203.0.113.7", 1)).toBe("203.0.113.7");
  });

  it("gives a rotating forged prefix the same address every time", () => {
    const seen = new Set(
      Array.from({ length: 20 }, (_, index) =>
        clientAddressFromForwardedFor(`10.0.${index}.1, 198.51.100.20`, 1),
      ),
    );
    expect([...seen]).toEqual(["198.51.100.20"]);
  });

  it("counts hops from the right when several proxies stand in front", () => {
    // client → CDN (appends client) → nginx (appends CDN edge) → app
    expect(clientAddressFromForwardedFor("6.6.6.6, 203.0.113.7, 192.0.2.10", 2)).toBe(
      "203.0.113.7",
    );
  });

  it("uses the leftmost entry when fewer proxies were passed than trusted", () => {
    expect(clientAddressFromForwardedFor("203.0.113.7", 2)).toBe("203.0.113.7");
  });

  it("trusts nothing when the application is reached directly", () => {
    expect(clientAddressFromForwardedFor("203.0.113.7", 0)).toBeNull();
  });

  it("returns nothing for an absent or empty header", () => {
    expect(clientAddressFromForwardedFor(null, 1)).toBeNull();
    expect(clientAddressFromForwardedFor(undefined, 1)).toBeNull();
    expect(clientAddressFromForwardedFor("", 1)).toBeNull();
    expect(clientAddressFromForwardedFor(" , ", 1)).toBeNull();
  });

  it("refuses an entry that is not an address", () => {
    expect(clientAddressFromForwardedFor("203.0.113.7, unknown", 1)).toBeNull();
    expect(clientAddressFromForwardedFor("203.0.113.7, 999.1.1.1", 1)).toBeNull();
  });

  it("spells one client one way, whatever the proxy wrote", () => {
    expect(clientAddressFromForwardedFor("203.0.113.7:51234", 1)).toBe("203.0.113.7");
    expect(clientAddressFromForwardedFor("::ffff:203.0.113.7", 1)).toBe("203.0.113.7");
    expect(clientAddressFromForwardedFor("[2001:DB8::1]:443", 1)).toBe("2001:db8::1");
    expect(clientAddressFromForwardedFor("2001:db8::1", 1)).toBe("2001:db8::1");
  });
});
