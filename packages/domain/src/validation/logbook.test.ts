import { describe, expect, it } from "vitest";
import { logEntryInputSchema, updateLogEntryInputSchema } from "./logbook";
import { fieldMessageKeys } from "./primitives";
import { DEBT, MOTORCYCLE, PARTNER } from "../test/ids";

describe("logEntryInputSchema", () => {
  const note = {
    day: "2026-09-18",
    kind: "INCIDENT",
    text: "Accident at the roundabout; the police took a statement.",
    motorcycleId: MOTORCYCLE,
  };

  it("accepts a note about a motorcycle, a driver, both, or the fleet", () => {
    expect(logEntryInputSchema.safeParse(note).success).toBe(true);
    expect(logEntryInputSchema.safeParse({ ...note, driverId: PARTNER }).success).toBe(true);
    expect(
      logEntryInputSchema.safeParse({ ...note, motorcycleId: null, driverId: null }).success,
    ).toBe(true);
    const parsed = logEntryInputSchema.parse({ ...note, text: "  Trimmed  " });
    expect(parsed.text).toBe("Trimmed");
  });

  it("refuses a blank note as an empty field, and a novel as too long", () => {
    const blank = logEntryInputSchema.safeParse({ ...note, text: "   " });
    expect(blank.success).toBe(false);
    expect(fieldMessageKeys(blank.error!)).toEqual({ text: "common.requiredField" });

    const novel = logEntryInputSchema.safeParse({ ...note, text: "x".repeat(2001) });
    expect(novel.success).toBe(false);
    expect(fieldMessageKeys(novel.error!)).toEqual({ text: "validation.textTooLong" });
    expect(logEntryInputSchema.safeParse({ ...note, text: "x".repeat(2000) }).success).toBe(true);
  });

  it("refuses a kind the logbook does not know, and a day that is not one", () => {
    expect(logEntryInputSchema.safeParse({ ...note, kind: "GOSSIP" }).success).toBe(false);
    const day = logEntryInputSchema.safeParse({ ...note, day: "18/09/2026" });
    expect(day.success).toBe(false);
    expect(fieldMessageKeys(day.error!)).toEqual({ day: "validation.dateFormat" });
  });

  it("refuses a subject that is not an id", () => {
    expect(logEntryInputSchema.safeParse({ ...note, motorcycleId: "moto 5" }).success).toBe(false);
    expect(logEntryInputSchema.safeParse({ ...note, driverId: "" }).success).toBe(false);
  });
});

describe("updateLogEntryInputSchema", () => {
  it("is the same note with the id it corrects and why", () => {
    const corrected = {
      id: DEBT,
      day: "2026-09-18",
      kind: "MAINTENANCE",
      text: "Back on the road.",
      reason: "wrong kind",
    };
    expect(updateLogEntryInputSchema.safeParse(corrected).success).toBe(true);
    const unexplained = updateLogEntryInputSchema.safeParse({ ...corrected, reason: " " });
    expect(unexplained.success).toBe(false);
    expect(fieldMessageKeys(unexplained.error!)).toEqual({ reason: "common.requiredField" });
    expect(updateLogEntryInputSchema.safeParse({ ...corrected, id: "42" }).success).toBe(false);
  });
});
