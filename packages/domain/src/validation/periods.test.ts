import { describe, expect, it } from "vitest";
import {
  correctStandDownInputSchema,
  correctSuspensionInputSchema,
  endPeriodInputSchema,
  motorcycleTermsInputSchema,
  returnToServiceInputSchema,
  standDownInputSchema,
  suspensionInputSchema,
  workingWeekInputSchema,
} from "./periods";
import { fieldMessageKeys } from "./primitives";
import { MUTATION } from "../test/ids";

const refusalsOf = (result: { success: boolean; error?: unknown }) =>
  result.success ? {} : fieldMessageKeys(result.error as never);

describe("a stand-down", () => {
  const declared = { motorcycleId: MUTATION, startsOn: "2026-09-08", reason: "REPAIR" };

  it("carries the title of the task that follows it up, when one is asked for", () => {
    expect(
      standDownInputSchema.parse({ ...declared, taskTitle: "Réparer la moto 3" }).taskTitle,
    ).toBe("Réparer la moto 3");
    expect(standDownInputSchema.parse(declared).taskTitle).toBeUndefined();
  });

  it("ends by the first day the motorcycle rode again, its task left open unless asked", () => {
    expect(returnToServiceInputSchema.parse({ id: MUTATION, backOn: "2026-09-10" })).toEqual({
      id: MUTATION,
      backOn: "2026-09-10",
      completeTask: false,
    });
  });

  it("is declared from a day, open until it has a last one", () => {
    expect(standDownInputSchema.safeParse(declared).success).toBe(true);
    expect(standDownInputSchema.safeParse({ ...declared, endsOn: "2026-09-08" }).success).toBe(
      true,
    );
  });

  it("refuses a last day before the first, on the last day", () => {
    expect(
      refusalsOf(standDownInputSchema.safeParse({ ...declared, endsOn: "2026-09-07" })),
    ).toEqual({ endsOn: "validation.endBeforeStart" });
  });

  it('refuses a reason it does not know, and "other" that does not say what', () => {
    expect(standDownInputSchema.safeParse({ ...declared, reason: "HOLIDAY" }).success).toBe(false);
    expect(refusalsOf(standDownInputSchema.safeParse({ ...declared, reason: "OTHER" }))).toEqual({
      notes: "validation.otherNeedsNote",
    });
    expect(
      standDownInputSchema.safeParse({ ...declared, reason: "OTHER", notes: "Flood" }).success,
    ).toBe(true);
  });

  it("is corrected with its own reason and a reason for the change, kept apart", () => {
    const correction = {
      id: MUTATION,
      startsOn: "2026-09-08",
      reason: "PAPERS",
      changeReason: "Wrong cause",
    };
    expect(correctStandDownInputSchema.safeParse(correction).success).toBe(true);
    expect(
      refusalsOf(correctStandDownInputSchema.safeParse({ ...correction, changeReason: "" })),
    ).toHaveProperty("changeReason");
  });

  it("is ended with its last day and nothing else", () => {
    expect(endPeriodInputSchema.safeParse({ id: MUTATION, endsOn: "2026-09-12" }).success).toBe(
      true,
    );
    expect(endPeriodInputSchema.safeParse({ id: MUTATION }).success).toBe(false);
  });
});

describe("a suspension", () => {
  it("runs from a day, and never ends before it starts", () => {
    const declared = { driverId: MUTATION, startsOn: "2026-09-08" };
    expect(suspensionInputSchema.safeParse(declared).success).toBe(true);
    expect(
      refusalsOf(suspensionInputSchema.safeParse({ ...declared, endsOn: "2026-09-01" })),
    ).toEqual({ endsOn: "validation.endBeforeStart" });
    expect(
      correctSuspensionInputSchema.safeParse({
        id: MUTATION,
        startsOn: "2026-09-08",
        endsOn: "2026-09-09",
        changeReason: "Came back early",
      }).success,
    ).toBe(true);
  });
});

describe("a working week", () => {
  const week = {
    startsOn: "2026-10-05",
    monday: "DUE",
    tuesday: "DUE",
    wednesday: "DUE",
    thursday: "DUE",
    friday: "DUE",
    saturday: "DRIVER",
    sunday: "REST",
    reason: "Sundays off",
  };

  it("names each weekday's kind, and why it changes", () => {
    expect(workingWeekInputSchema.safeParse(week).success).toBe(true);
    expect(workingWeekInputSchema.safeParse({ ...week, sunday: "HOLIDAY" }).success).toBe(false);
    expect(refusalsOf(workingWeekInputSchema.safeParse({ ...week, reason: "" }))).toHaveProperty(
      "reason",
    );
  });
});

describe("a motorcycle's terms", () => {
  const terms = {
    motorcycleId: MUTATION,
    startsOn: "2026-09-27",
    dailyTarget: 7000,
    maintenanceShare: 1000,
    reason: "New route",
  };

  it("keep the share below the target, as a motorcycle's always did", () => {
    expect(motorcycleTermsInputSchema.safeParse(terms).success).toBe(true);
    expect(
      refusalsOf(motorcycleTermsInputSchema.safeParse({ ...terms, maintenanceShare: 7000 })),
    ).toEqual({ maintenanceShare: "validation.maintenanceShareTooHigh" });
    expect(motorcycleTermsInputSchema.safeParse({ ...terms, dailyTarget: 0 }).success).toBe(false);
  });
});
