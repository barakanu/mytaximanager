import { describe, expect, it } from "vitest";
import { isUuid } from "./uuid";

describe("isUuid", () => {
  it("accepts the ids this system mints", () => {
    // Prisma's `uuid(7)`, as every record's primary key arrives.
    expect(isUuid("0192f1d8-3c4b-7a5e-9f00-112233445566")).toBe(true);
    // `crypto.randomUUID()` on the device, which mints a v4.
    expect(isUuid("f47ac10b-58cc-4372-a567-0e02b2c3d479")).toBe(true);
    // Upper case travels in a URL as readily as lower.
    expect(isUuid("F47AC10B-58CC-4372-A567-0E02B2C3D479")).toBe(true);
    // The two reserved ids, which a fixture may hand us.
    expect(isUuid("00000000-0000-0000-0000-000000000000")).toBe(true);
    expect(isUuid("ffffffff-ffff-ffff-ffff-ffffffffffff")).toBe(true);
  });

  /**
   * These are the inputs where this predicate and the `uuid` column disagree:
   * PostgreSQL takes any thirty-two hex digits, and these are thirty-two hex
   * digits naming a version or a variant no generator produces. Refusing them
   * is the decision, not an accident — written down here so the next reader
   * finds it rather than rediscovering it with a fuzzer.
   */
  it("refuses hex that no generator could have produced", () => {
    // Version nibble 0, then 9: outside the versions that exist.
    expect(isUuid("550e8400-e29b-01d4-0716-446655440000")).toBe(false);
    expect(isUuid("12345678-1234-9234-8234-123456789012")).toBe(false);
    // A v4 with variant nibble `c`, which is not one of 8/9/a/b.
    expect(isUuid("12345678-1234-4234-c234-123456789012")).toBe(false);
    // The max id is whitelisted in lower case only.
    expect(isUuid("FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF")).toBe(false);
  });

  it("refuses what is not an id at all", () => {
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("0192f1d8-3c4b-7a5e-9f00-11223344556")).toBe(false);
    expect(isUuid("0192f1d8-3c4b-7a5e-9f00-112233445566 ")).toBe(false);
    expect(isUuid("' OR 1=1 --")).toBe(false);
    expect(isUuid("")).toBe(false);
  });

  it("refuses a missing value, so a caller may hand it one", () => {
    expect(isUuid(null)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});
