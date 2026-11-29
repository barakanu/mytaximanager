import { describe, expect, it } from "vitest";
import { DEFAULT_FLEET_SETTINGS } from "@mtm/domain";
import {
  completenessTone,
  isProjectionMeaningful,
  meetsTarget,
  recoveryTone,
  returnTone,
  targetTone,
} from "./quality";

/** The thresholds a new database starts from: 85 %, bands at 100, 95 and 80, three years. */
const SETTINGS = DEFAULT_FLEET_SETTINGS;
const HEALTHY_RATE = SETTINGS.targetMetRate;

describe("completenessTone", () => {
  it("says nothing when there is nothing to divide by", () => {
    expect(completenessTone(null, SETTINGS)).toBe("default");
  });

  it("reads as good only when every operable day carries an entry", () => {
    expect(completenessTone(100, SETTINGS)).toBe("positive");
    expect(completenessTone(99.9, SETTINGS)).toBe("default");
  });

  it("does not raise an alarm over a single missing day in a quarter", () => {
    // 359 of 360 days recorded: a caveat, not an emergency.
    expect(completenessTone((359 / 360) * 100, SETTINGS)).toBe("default");
  });

  it("warns once a fifth of the record is thin, and escalates below that", () => {
    expect(completenessTone(94, SETTINGS)).toBe("warning");
    expect(completenessTone(80, SETTINGS)).toBe("warning");
    expect(completenessTone(79.9, SETTINGS)).toBe("critical");
    expect(completenessTone(0, SETTINGS)).toBe("critical");
  });
});

describe("recoveryTone", () => {
  it("flags a motorcycle that has cost more than it has earned", () => {
    expect(recoveryTone(-2.4)).toBe("critical");
  });

  it("celebrates one that has paid for itself", () => {
    expect(recoveryTone(100)).toBe("positive");
    expect(recoveryTone(140)).toBe("positive");
  });

  it("stays neutral while it is on its way", () => {
    expect(recoveryTone(0)).toBe("default");
    expect(recoveryTone(62)).toBe("default");
    expect(recoveryTone(null)).toBe("default");
  });
});

describe("meetsTarget", () => {
  it("counts the threshold itself as met", () => {
    expect(meetsTarget(HEALTHY_RATE, SETTINGS)).toBe(true);
    expect(meetsTarget(HEALTHY_RATE - 1, SETTINGS)).toBe(false);
    expect(meetsTarget(100, SETTINGS)).toBe(true);
  });

  it("does not credit a motorcycle that had no target to meet", () => {
    expect(meetsTarget(null, SETTINGS)).toBe(false);
  });
});

describe("targetTone", () => {
  it("paints a rate the way meetsTarget reads it", () => {
    expect(targetTone(HEALTHY_RATE, SETTINGS)).toBe("positive");
    expect(targetTone(HEALTHY_RATE - 0.1, SETTINGS)).toBe("warning");
  });

  it("stays plain when there was no target", () => {
    expect(targetTone(null, SETTINGS)).toBe("default");
  });
});

describe("isProjectionMeaningful", () => {
  it("keeps a projection a reader could act on", () => {
    expect(isProjectionMeaningful(12, SETTINGS)).toBe(true);
    expect(isProjectionMeaningful(156, SETTINGS)).toBe(true);
  });

  it("refuses one that only reflects a stalled pace", () => {
    // 585 weeks is eleven years: arithmetically true, and not a payback date.
    expect(isProjectionMeaningful(585, SETTINGS)).toBe(false);
    expect(isProjectionMeaningful(null, SETTINGS)).toBe(false);
  });
});

describe("the thresholds a manager sets", () => {
  const stricter = {
    ...SETTINGS,
    targetMetRate: 95,
    completenessGoodFrom: 98,
    completenessFairFrom: 90,
    completenessPoorFrom: 60,
    paybackHorizonWeeks: 52,
  };

  it("move where a figure turns from one colour to the next", () => {
    expect(meetsTarget(90, stricter)).toBe(false);
    expect(targetTone(95, stricter)).toBe("positive");
    expect(completenessTone(98, stricter)).toBe("positive");
    expect(completenessTone(85, stricter)).toBe("warning");
    expect(completenessTone(59, stricter)).toBe("critical");
    expect(isProjectionMeaningful(60, stricter)).toBe(false);
  });
});

describe("returnTone", () => {
  it("paints a gain green, a loss red, and an even or unknown return in plain ink", () => {
    expect(returnTone(12)).toBe("positive");
    expect(returnTone(-8)).toBe("critical");
    expect(returnTone(0)).toBe("default");
    expect(returnTone(null)).toBe("default");
  });
});
