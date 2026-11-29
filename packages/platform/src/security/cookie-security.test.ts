import { describe, expect, it } from "vitest";
import { cookieSecurity } from "./cookie-security";

describe("cookieSecurity", () => {
  it("lets COOKIE_SECURE force Secure on, for TLS ended at a proxy in front of http", () => {
    for (const value of ["true", "1", " TRUE "]) {
      expect(cookieSecurity({ COOKIE_SECURE: value, APP_URL: "http://app:3000" })).toEqual({
        secure: true,
        forced: true,
      });
    }
  });

  it("lets COOKIE_SECURE force it off, and says it was forced", () => {
    for (const value of ["false", "0"]) {
      expect(
        cookieSecurity({
          COOKIE_SECURE: value,
          NODE_ENV: "production",
          APP_URL: "https://fleet.example.com",
        }),
      ).toEqual({ secure: false, forced: true });
    }
  });

  it("is Secure for a production build, whatever APP_URL says", () => {
    expect(cookieSecurity({ NODE_ENV: "production", APP_URL: "http://127.0.0.1:3000" })).toEqual({
      secure: true,
      forced: false,
    });
  });

  it("otherwise follows APP_URL's scheme, and reads any other value as no override", () => {
    expect(cookieSecurity({ APP_URL: "https://fleet.example.com" }).secure).toBe(true);
    expect(cookieSecurity({ APP_URL: "http://localhost:3010" }).secure).toBe(false);
    expect(cookieSecurity({})).toEqual({ secure: false, forced: false });
    expect(cookieSecurity({ COOKIE_SECURE: "yes", APP_URL: "http://localhost:3010" })).toEqual({
      secure: false,
      forced: false,
    });
  });
});
