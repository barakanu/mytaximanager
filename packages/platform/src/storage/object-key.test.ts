import { describe, expect, it } from "vitest";
import { ACCEPTED_CONTENT_TYPES } from "@mtm/domain/attachments";
import { toBusinessDay } from "@mtm/domain/business-day";
import { buildObjectKey, dayFromObjectKey, isMintedObjectKey } from "./object-key";

const DAY = toBusinessDay("2026-09-09");
const FLEET = "00000000-0000-7000-8000-000000000001";

describe("buildObjectKey", () => {
  it("prefixes the fleet, then nests by month and day", () => {
    const key = buildObjectKey("image/jpeg", DAY, FLEET);
    expect(key.startsWith(`${FLEET}/2026-09/2026-09-09/`)).toBe(true);
    expect(key.endsWith(".jpg")).toBe(true);
  });

  it("never uses the original file name", () => {
    const key = buildObjectKey("application/pdf", toBusinessDay("2026-03-01"), FLEET);
    expect(key).not.toMatch(/invoice|document|scan/i);
    expect(key.endsWith(".pdf")).toBe(true);
  });
});

describe("dayFromObjectKey", () => {
  it("reads the business day back out of a key it produced", () => {
    const key = buildObjectKey("image/jpeg", DAY, FLEET);
    expect(dayFromObjectKey(key)).toBe("2026-09-09");
  });

  it("still reads a pre-SaaS key without a fleet prefix", () => {
    expect(dayFromObjectKey("2026-09/2026-09-09/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg")).toBe(
      "2026-09-09",
    );
  });

  it("rejects a key that is not this application's layout", () => {
    expect(dayFromObjectKey("random/uuid.jpg")).toBeNull();
    expect(dayFromObjectKey("2026-09/2026-10-01/uuid.jpg")).toBeNull();
  });

  it("reads no day out of a date the calendar does not have", () => {
    const impossible = `${FLEET}/2026-02/2026-02-30/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg`;
    expect(dayFromObjectKey(impossible)).toBeNull();
    expect(isMintedObjectKey(impossible)).toBe(false);
  });
});

describe("isMintedObjectKey", () => {
  it("accepts a key this module just produced, for every accepted type", () => {
    for (const type of ACCEPTED_CONTENT_TYPES) {
      expect(isMintedObjectKey(buildObjectKey(type, DAY, FLEET))).toBe(true);
    }
  });

  it("accepts a legacy key minted before the fleet prefix", () => {
    expect(isMintedObjectKey("2026-09/2026-09-09/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.jpg")).toBe(
      true,
    );
  });

  it("rejects a path that merely starts with a date", () => {
    expect(isMintedObjectKey("2026-09/2026-09-09/not-a-uuid.jpg")).toBe(false);
    expect(isMintedObjectKey("2026-09/2026-09-09/../../../etc/passwd.jpg")).toBe(false);
    expect(isMintedObjectKey("2026-09/2026-09-09/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.exe")).toBe(
      false,
    );
    expect(isMintedObjectKey("2026-09/2026-10-01/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg")).toBe(
      false,
    );
    expect(
      isMintedObjectKey("2026-09/2026-09-09/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg/x.jpg"),
    ).toBe(false);
  });
});
