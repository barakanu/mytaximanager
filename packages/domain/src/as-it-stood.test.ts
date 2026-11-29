import { describe, expect, it } from "vitest";
import { happenedBy, stoodAtEndOf } from "./as-it-stood";
import { toBusinessDay } from "./calendar/business-day";

const day = toBusinessDay;
/** Two hours ahead of UTC: 22:30 UTC on the 9th is already the 10th there. */
const ZONE = "Africa/Maputo";

describe("happenedBy", () => {
  it("reads the instant on the fleet's calendar, not on the server's", () => {
    const lateEvening = new Date("2026-06-09T22:30:00Z");
    expect(happenedBy(lateEvening, day("2026-06-09"), ZONE)).toBe(false);
    expect(happenedBy(lateEvening, day("2026-06-10"), ZONE)).toBe(true);
    expect(happenedBy(lateEvening, day("2026-06-09"), "UTC")).toBe(true);
  });

  it("never counts an instant that did not happen", () => {
    expect(happenedBy(null, day("2030-01-01"), ZONE)).toBe(false);
  });
});

describe("stoodAtEndOf", () => {
  const written = new Date("2026-06-10T08:00:00Z");
  const voided = new Date("2026-10-05T08:00:00Z");

  it("is not there before it was written, whatever day it carries", () => {
    expect(stoodAtEndOf({ createdAt: written, voidedAt: null }, day("2026-06-09"), ZONE)).toBe(
      false,
    );
    expect(stoodAtEndOf({ createdAt: written, voidedAt: null }, day("2026-06-10"), ZONE)).toBe(
      true,
    );
  });

  it("stands until the end of the day before its void, and not after", () => {
    const record = { createdAt: written, voidedAt: voided };
    expect(stoodAtEndOf(record, day("2026-10-04"), ZONE)).toBe(true);
    expect(stoodAtEndOf(record, day("2026-10-05"), ZONE)).toBe(false);
  });

  it("never stood when it was written and voided the same day", () => {
    const record = { createdAt: written, voidedAt: new Date("2026-06-10T09:00:00Z") };
    expect(stoodAtEndOf(record, day("2026-06-10"), ZONE)).toBe(false);
  });
});
