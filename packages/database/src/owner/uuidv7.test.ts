import { describe, expect, it } from "vitest";
import { uuidv7 } from "./uuidv7";

/**
 * The identifiers the owner's tools write where the application's client
 * would have: a version 7 UUID, ordered by the instant it was made, as
 * Prisma's `uuid(7)` default is.
 */
describe("uuidv7", () => {
  it("is a well-formed version 7, RFC 4122 variant UUID", () => {
    expect(uuidv7()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("carries its instant in its first 48 bits, so later ones sort after", () => {
    const at = Date.UTC(2026, 8, 27, 11, 0, 0);
    const id = uuidv7(at);
    expect(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(at);
    expect(uuidv7(at + 1) > id).toBe(true);
  });

  it("differs from one made in the same millisecond", () => {
    const at = Date.UTC(2026, 8, 27);
    expect(uuidv7(at)).not.toBe(uuidv7(at));
  });
});
