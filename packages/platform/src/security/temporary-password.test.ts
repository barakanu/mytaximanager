import { describe, expect, it } from "vitest";
import { PASSWORD_MIN_LENGTH } from "@mtm/domain";
import {
  TEMPORARY_PASSWORD_LIFETIME_MS,
  generateTemporaryPassword,
  temporaryPasswordExpiry,
  temporaryPasswordHasExpired,
} from "./temporary-password";

describe("temporary password lifetime", () => {
  it("lasts 72 hours from issue", () => {
    const issued = new Date("2026-09-16T08:00:00Z");
    expect(TEMPORARY_PASSWORD_LIFETIME_MS).toBe(72 * 3600 * 1000);
    expect(temporaryPasswordExpiry(issued).toISOString()).toBe("2026-09-19T08:00:00.000Z");
  });

  it("has expired at its expiry, not a moment before, and never without one", () => {
    const expiresAt = new Date("2026-09-19T08:00:00Z");
    expect(temporaryPasswordHasExpired(expiresAt, expiresAt.getTime() - 1)).toBe(false);
    expect(temporaryPasswordHasExpired(expiresAt, expiresAt.getTime())).toBe(true);
    expect(temporaryPasswordHasExpired(null, Date.now())).toBe(false);
  });
});

describe("generateTemporaryPassword", () => {
  it("is three groups of four, with nothing that reads as another character", () => {
    for (let run = 0; run < 200; run += 1) {
      const password = generateTemporaryPassword();
      expect(password).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
      expect(password).not.toMatch(/[01lo]/);
    }
  });

  it("clears the minimum length a chosen password must have", () => {
    expect(generateTemporaryPassword().length).toBeGreaterThanOrEqual(PASSWORD_MIN_LENGTH);
  });

  it("does not repeat", () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generateTemporaryPassword()));
    expect(seen.size).toBe(1000);
  });

  it("uses the whole alphabet", () => {
    const characters = new Set(
      Array.from({ length: 500 }, () => generateTemporaryPassword().replaceAll("-", "")).join(""),
    );
    expect(characters.size).toBe(32);
  });
});
