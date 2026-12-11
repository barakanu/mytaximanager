import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTransports, webAuthnRpFromAppUrl } from "./webauthn";

describe("webAuthnRpFromAppUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the relying party from APP_URL", () => {
    expect(webAuthnRpFromAppUrl("https://fleet.example.com/app")).toEqual({
      rpID: "fleet.example.com",
      rpName: "MyTaxiManager",
      origin: "https://fleet.example.com",
      expectedOrigins: ["https://fleet.example.com"],
    });
  });

  it("accepts both loopback spellings when APP_URL is one of them", () => {
    expect(webAuthnRpFromAppUrl("http://localhost:3010").expectedOrigins).toEqual([
      "http://localhost:3010",
      "http://127.0.0.1:3010",
    ]);
    expect(webAuthnRpFromAppUrl("http://127.0.0.1:3010").expectedOrigins).toEqual([
      "http://127.0.0.1:3010",
      "http://localhost:3010",
    ]);
  });

  it("refuses a missing, relative or hostless URL", () => {
    vi.stubEnv("APP_URL", "");
    expect(() => webAuthnRpFromAppUrl(undefined)).toThrow(/APP_URL is required/);
    expect(() => webAuthnRpFromAppUrl("")).toThrow(/APP_URL is required/);
    expect(() => webAuthnRpFromAppUrl("not a url")).toThrow(/absolute URL/);
    expect(() => webAuthnRpFromAppUrl("file:///")).toThrow(/hostname/);
  });

  it("falls back to the process environment when no argument is given", () => {
    vi.stubEnv("APP_URL", "https://books.example.test");
    expect(webAuthnRpFromAppUrl().rpID).toBe("books.example.test");
  });
});

describe("parseTransports", () => {
  it("splits a stored list and drops empties", () => {
    expect(parseTransports(null)).toBeUndefined();
    expect(parseTransports("")).toBeUndefined();
    expect(parseTransports("internal,hybrid")).toEqual(["internal", "hybrid"]);
    expect(parseTransports(",usb,")).toEqual(["usb"]);
  });
});
