import { describe, expect, it } from "vitest";
import { ShortfallReason } from "./enums";
import { EVERY_DAY, MONDAY_TO_FRIDAY, MONDAY_TO_SATURDAY, type Weekday } from "./operating-terms";
import {
  type RevenueForPerformance,
  computePerformance,
  indexRevenues,
  performanceByMotorcycle,
} from "./performance";
import { type BusinessDay, toBusinessDay } from "./calendar/business-day";
import { type TestBike, bike, calendarOf, takings } from "./test/performance";

type Revenues = Parameters<typeof computePerformance>[1];

/** A fleet's performance over a range, on a week with these working days DUE. */
const performanceOver = (
  fleet: readonly TestBike[],
  revenues: Revenues,
  from: BusinessDay,
  to: BusinessDay,
  workingDays: readonly Weekday[],
) => computePerformance(fleet, revenues, from, to, calendarOf(fleet, workingDays));

/** The same, motorcycle by motorcycle. */
const performanceEach = (
  fleet: readonly TestBike[],
  revenues: Revenues,
  from: BusinessDay,
  to: BusinessDay,
  workingDays: readonly Weekday[],
) => performanceByMotorcycle(fleet, revenues, from, to, calendarOf(fleet, workingDays));

// Reference week: Monday 7 to Sunday 13 September 2026.
const MONDAY = toBusinessDay("2026-09-07");
const FRIDAY = toBusinessDay("2026-09-11");
const SATURDAY = toBusinessDay("2026-09-12");
const SUNDAY = toBusinessDay("2026-09-13");
const WEEKDAYS = ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11"];

describe("operability", () => {
  /** Operable days of one motorcycle over a range, as the report counts them. */
  const operable = (
    motorcycle: TestBike,
    from: string,
    to: string,
    workingDays: readonly Weekday[],
  ) =>
    performanceOver([motorcycle], [], toBusinessDay(from), toBusinessDay(to), workingDays)
      .operableDays;

  it("excludes days the fleet does not work", () => {
    expect(operable(bike(1, "2026-01-01"), "2026-09-12", "2026-09-12", MONDAY_TO_FRIDAY)).toBe(0);
    // The same Saturday counts for a fleet that works six days.
    expect(operable(bike(1, "2026-01-01"), "2026-09-12", "2026-09-12", MONDAY_TO_SATURDAY)).toBe(1);
  });

  it("excludes a motorcycle not yet in service", () => {
    // Weeks pass between purchase and entry into service while paperwork is
    // completed: those are not missed working days.
    expect(operable(bike(1, "2026-09-08"), "2026-09-07", "2026-09-07", MONDAY_TO_FRIDAY)).toBe(0);
    expect(operable(bike(1, "2026-09-08"), "2026-09-08", "2026-09-08", MONDAY_TO_FRIDAY)).toBe(1);
  });

  it("excludes a motorcycle that never entered service", () => {
    expect(operable(bike(1, null), "2026-09-07", "2026-09-13", EVERY_DAY)).toBe(0);
  });

  it("excludes a motorcycle that left the fleet, after its last day", () => {
    const sold = bike(1, "2026-01-01", "2026-09-08");
    expect(operable(sold, "2026-09-09", "2026-09-09", MONDAY_TO_FRIDAY)).toBe(0);
    expect(operable(sold, "2026-09-08", "2026-09-08", MONDAY_TO_FRIDAY)).toBe(1);
  });

  it("counts the operable days the fleet's own week allows", () => {
    const inService = bike(1, "2026-01-01");
    expect(operable(inService, "2026-09-07", "2026-09-13", MONDAY_TO_FRIDAY)).toBe(5);
    expect(operable(inService, "2026-09-07", "2026-09-13", MONDAY_TO_SATURDAY)).toBe(6);
    expect(operable(inService, "2026-09-07", "2026-09-13", EVERY_DAY)).toBe(7);
  });
});

describe("a perfect week", () => {
  const fleet = [bike(1, "2026-01-01"), bike(2, "2026-01-01")];
  const revenues = fleet.flatMap((b) => WEEKDAYS.map((day) => takings(b.number, day, 6000)));

  it("reaches 100% on both targets", () => {
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.grossTarget).toBe(60_000);
    expect(result.adjustedTarget).toBe(60_000);
    expect(result.actual).toBe(60_000);
    expect(result.shortfall).toBe(0);
    expect(result.grossRate).toBe(100);
    expect(result.adjustedRate).toBe(100);
    expect(result.daysWorked).toBe(10);
    expect(result.unrecordedDays).toBe(0);
    expect(result.completenessRate).toBe(100);
  });

  it("expects more of the same week when the fleet works six days", () => {
    // The identical entries now cover only five of six expected days, so the
    // sixth shows up as unrecorded rather than silently disappearing.
    const result = performanceOver(fleet, revenues, MONDAY, SATURDAY, MONDAY_TO_SATURDAY);
    expect(result.grossTarget).toBe(72_000);
    expect(result.actual).toBe(60_000);
    expect(result.unrecordedDays).toBe(2);
  });
});

describe("setbacks endured versus decisions taken", () => {
  const fleet = [bike(1, "2026-01-01")];

  it("penalises a day lost to rain", () => {
    const revenues = [
      takings(1, "2026-09-07", 6000),
      takings(1, "2026-09-08", 0, ShortfallReason.RAIN),
      takings(1, "2026-09-09", 6000),
      takings(1, "2026-09-10", 6000),
      takings(1, "2026-09-11", 6000),
    ];
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.grossTarget).toBe(30_000);
    expect(result.adjustedTarget).toBe(30_000); // rain excuses nothing
    expect(result.actual).toBe(24_000);
    expect(result.adjustedRate).toBe(80);
    expect(result.daysLost).toBe(1);
  });

  it("does not penalise a deliberate maintenance day", () => {
    // The heart of the distinction: servicing a motorcycle is a good decision
    // and must not read as underperformance.
    const revenues = [
      takings(1, "2026-09-07", 6000),
      takings(1, "2026-09-08", 0, ShortfallReason.MAINTENANCE),
      takings(1, "2026-09-09", 6000),
      takings(1, "2026-09-10", 6000),
      takings(1, "2026-09-11", 6000),
    ];
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.grossTarget).toBe(30_000);
    expect(result.adjustedTarget).toBe(24_000);
    expect(result.actual).toBe(24_000);
    expect(result.grossRate).toBe(80);
    expect(result.adjustedRate).toBe(100);
    expect(result.plannedStandDownDays).toBe(1);
    // A decision taken, listed among the decisions — never among the losses,
    // where a list headed by maintenance reads as a fleet that broke down.
    expect(result.plannedStandDownsByReason).toEqual([
      { reason: ShortfallReason.MAINTENANCE, days: 1, forgoneRevenue: 6000 },
    ]);
    expect(result.lossesByReason).toEqual([]);
  });

  it("keeps the setbacks and the decisions in two lists", () => {
    const revenues = [
      takings(1, "2026-09-07", 0, ShortfallReason.RAIN),
      takings(1, "2026-09-08", 0, ShortfallReason.MAINTENANCE),
      takings(1, "2026-09-09", 3000, ShortfallReason.BREAKDOWN),
      takings(1, "2026-09-10", 0, ShortfallReason.PUBLIC_HOLIDAY),
      takings(1, "2026-09-11", 6000),
    ];
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.lossesByReason).toEqual([
      { reason: ShortfallReason.RAIN, days: 1, forgoneRevenue: 6000 },
      { reason: ShortfallReason.BREAKDOWN, days: 1, forgoneRevenue: 3000 },
    ]);
    expect(result.plannedStandDownsByReason).toEqual([
      { reason: ShortfallReason.MAINTENANCE, days: 1, forgoneRevenue: 6000 },
      { reason: ShortfallReason.PUBLIC_HOLIDAY, days: 1, forgoneRevenue: 6000 },
    ]);
  });
});

describe("every operable day is counted once", () => {
  const fleet = [bike(1, "2026-01-01")];
  const partsOf = (result: ReturnType<typeof computePerformance>) =>
    result.daysWorked + result.daysLost + result.plannedStandDownDays + result.unrecordedDays;

  it("adds the four counts up to the operable days", () => {
    const revenues = [
      takings(1, "2026-09-07", 6000),
      takings(1, "2026-09-08", 0, ShortfallReason.RAIN),
      takings(1, "2026-09-09", 2500, ShortfallReason.BREAKDOWN),
      takings(1, "2026-09-10", 0, ShortfallReason.MAINTENANCE),
      // Friday is not recorded.
    ];
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.operableDays).toBe(5);
    expect(result.daysWorked).toBe(2);
    expect(result.daysLost).toBe(1);
    expect(result.plannedStandDownDays).toBe(1);
    expect(result.unrecordedDays).toBe(1);
    expect(partsOf(result)).toBe(result.operableDays);
  });

  it("counts a stand-down that still collected something as a stand-down, not also as worked", () => {
    // Serviced in the morning, on the road in the afternoon: the day was taken
    // off the adjusted target by the decision, so it cannot also be a day
    // worked against that target. The cash it brought in is still cash.
    const revenues = [
      takings(1, "2026-09-07", 6000),
      takings(1, "2026-09-08", 2000, ShortfallReason.MAINTENANCE),
      takings(1, "2026-09-09", 6000),
      takings(1, "2026-09-10", 6000),
      takings(1, "2026-09-11", 6000),
    ];
    const result = performanceOver(fleet, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.actual).toBe(26_000);
    expect(result.adjustedTarget).toBe(24_000);
    expect(result.daysWorked).toBe(4);
    expect(result.plannedStandDownDays).toBe(1);
    expect(partsOf(result)).toBe(result.operableDays);
    expect(result.plannedStandDownsByReason).toEqual([
      { reason: ShortfallReason.MAINTENANCE, days: 1, forgoneRevenue: 4000 },
    ]);
  });

  it("holds across a fleet with every kind of day in it", () => {
    const wide = [
      bike(1, "2026-01-01"),
      bike(2, "2026-09-09"),
      bike(3, "2026-01-01", "2026-09-08"),
    ];
    const revenues = [
      takings(1, "2026-09-07", 7000, ShortfallReason.GRANTED_DAY),
      takings(1, "2026-09-08", 0, ShortfallReason.DRIVER_ABSENT),
      takings(1, "2026-09-10", 4000),
      takings(2, "2026-09-09", 0, ShortfallReason.PUBLIC_HOLIDAY),
      takings(2, "2026-09-11", 6000),
      takings(3, "2026-09-07", 6000),
      // Bike 3 left the fleet on Tuesday; Wednesday's takings are cash, not a day due.
      takings(3, "2026-09-09", 1000),
    ];
    const result = performanceOver(wide, revenues, MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    // Bike 1: five days; bike 2: Wednesday to Friday; bike 3: Monday and Tuesday.
    expect(result.operableDays).toBe(10);
    expect(partsOf(result)).toBe(10);
    expect(result.actual).toBe(24_000);
  });
});

describe("unrecorded days", () => {
  it("tells them apart from days recorded as having no revenue", () => {
    // A poorly recorded week must not look like a catastrophic one: the
    // completeness rate says whether the figures can be trusted.
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, "2026-09-07", 6000), takings(1, "2026-09-08", 6000)],
      MONDAY,
      FRIDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.unrecordedDays).toBe(3);
    expect(result.completenessRate).toBe(40);
    expect(result.adjustedTarget).toBe(30_000);
    expect(result.actual).toBe(12_000);
  });
});

describe("a mixed week across the fleet", () => {
  // One motorcycle immobilised all week after an incident, three running at
  // full pace, a fifth down to three days.
  const fleet = [1, 2, 3, 4, 5].map((n) => bike(n, "2026-01-01"));
  const days = ["2026-08-17", "2026-08-18", "2026-08-19", "2026-08-20", "2026-08-21"];

  const revenues: RevenueForPerformance[] = [
    ...days.map((day) => takings(1, day, 0, ShortfallReason.INCIDENT)),
    ...[2, 3, 4].flatMap((n) => days.map((day) => takings(n, day, 6000))),
    ...days.slice(0, 3).map((day) => takings(5, day, 6000)),
    ...days.slice(3).map((day) => takings(5, day, 0, ShortfallReason.BREAKDOWN)),
  ];

  it("recovers the total collected", () => {
    const result = performanceOver(
      fleet,
      revenues,
      toBusinessDay("2026-08-17"),
      toBusinessDay("2026-08-21"),
      MONDAY_TO_FRIDAY,
    );
    // 3 motorcycles × 5 days + 1 × 3 days = 18 payments of 6,000.
    expect(result.actual).toBe(108_000);
    expect(result.grossTarget).toBe(150_000);
    expect(result.grossRate).toBe(72);
  });

  it("ranks loss causes by forgone revenue", () => {
    const result = performanceOver(
      fleet,
      revenues,
      toBusinessDay("2026-08-17"),
      toBusinessDay("2026-08-21"),
      MONDAY_TO_FRIDAY,
    );
    expect(result.lossesByReason[0]).toEqual({
      reason: ShortfallReason.INCIDENT,
      days: 5,
      forgoneRevenue: 30_000,
    });
    expect(result.lossesByReason[1]).toEqual({
      reason: ShortfallReason.BREAKDOWN,
      days: 2,
      forgoneRevenue: 12_000,
    });
  });
});

describe("performanceByMotorcycle", () => {
  it("isolates each motorcycle and orders by fleet number", () => {
    const detail = performanceEach(
      [bike(3, "2026-01-01"), bike(1, "2026-01-01")],
      [takings(1, MONDAY, 6000), takings(3, MONDAY, 3000, ShortfallReason.RAIN)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(detail.map((entry) => entry.motorcycle.number)).toEqual([1, 3]);
    expect(detail[0]!.performance.actual).toBe(6000);
    expect(detail[1]!.performance.actual).toBe(3000);
  });
});

describe("edge cases", () => {
  it("returns null rates rather than dividing by zero", () => {
    const result = performanceOver([], [], MONDAY, FRIDAY, MONDAY_TO_FRIDAY);
    expect(result.grossRate).toBeNull();
    expect(result.adjustedRate).toBeNull();
    expect(result.actual).toBe(0);
  });

  it("ignores revenue outside the period", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, "2026-08-31", 6000)],
      MONDAY,
      FRIDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.actual).toBe(0);
    expect(result.unrecordedDays).toBe(5);
  });

  it("asks nothing of a day the fleet does not work, but counts what was handed over", () => {
    // Saturday is the driver's own, so it carries no target. Takings recorded on
    // it went into the cash box all the same, and a report that left them out
    // would disagree with the cash book by exactly that amount.
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, SATURDAY, 6000)],
      SATURDAY,
      SUNDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.operableDays).toBe(0);
    expect(result.grossTarget).toBe(0);
    expect(result.actual).toBe(6000);
  });

  it("counts that same Saturday for a fleet that works it", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, SATURDAY, 6000)],
      SATURDAY,
      SUNDAY,
      MONDAY_TO_SATURDAY,
    );
    expect(result.operableDays).toBe(1);
    expect(result.actual).toBe(6000);
    expect(result.adjustedRate).toBe(100);
  });
});

describe("history read as it was recorded", () => {
  it("judges a recorded day against the target frozen on its row", () => {
    // The target was 5,000 when Monday was recorded, and has since been raised
    // to 6,000. Monday was a full day then and stays one.
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, MONDAY, 5000, null, 5000)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.grossTarget).toBe(5000);
    expect(result.adjustedRate).toBe(100);
    expect(result.lossesByReason).toEqual([]);
  });

  it("asks an unrecorded day for the motorcycle's current target", () => {
    const result = performanceOver([bike(1, "2026-01-01")], [], MONDAY, MONDAY, MONDAY_TO_FRIDAY);
    expect(result.grossTarget).toBe(6000);
    expect(result.unrecordedDays).toBe(1);
  });

  it("counts takings from a day off as collected, without inventing a target", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [...WEEKDAYS.map((day) => takings(1, day, 6000)), takings(1, SATURDAY, 4000)],
      MONDAY,
      SUNDAY,
      MONDAY_TO_FRIDAY,
    );
    // The cash box got 34,000 this week; so does the report.
    expect(result.actual).toBe(34_000);
    expect(result.grossTarget).toBe(30_000);
    expect(result.operableDays).toBe(5);
  });

  it("ignores takings outside the period asked for", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, SATURDAY, 4000)],
      MONDAY,
      FRIDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.actual).toBe(0);
  });

  it("records no negative loss when a planned stand-down still beat the target", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01")],
      [takings(1, MONDAY, 7000, ShortfallReason.GRANTED_DAY)],
      MONDAY,
      MONDAY,
      MONDAY_TO_FRIDAY,
    );
    expect(result.plannedStandDownsByReason).toEqual([
      { reason: ShortfallReason.GRANTED_DAY, days: 1, forgoneRevenue: 0 },
    ]);
    expect(result.lossesByReason).toEqual([]);
  });
});

describe("an index built once", () => {
  it("gives the same performance over every range as the revenues it was built from", () => {
    const fleet = [bike(1, "2026-09-08"), bike(2, "2026-01-01", "2026-09-10"), bike(3, null)];
    const revenues = [
      takings(1, "2026-09-08", 6000),
      takings(1, "2026-09-09", 3000, ShortfallReason.RAIN),
      takings(1, SATURDAY, 2000),
      takings(2, MONDAY, 0, ShortfallReason.MAINTENANCE),
      takings(2, "2026-09-11", 4000),
      takings(3, "2026-09-09", 1500),
    ];
    const index = indexRevenues(revenues);
    for (const [from, to] of [
      [MONDAY, SUNDAY],
      [toBusinessDay("2026-09-09"), toBusinessDay("2026-09-10")],
      [SATURDAY, SATURDAY],
    ] as const) {
      expect(performanceOver(fleet, index, from, to, MONDAY_TO_FRIDAY)).toEqual(
        performanceOver(fleet, revenues, from, to, MONDAY_TO_FRIDAY),
      );
      expect(performanceEach(fleet, index, from, to, MONDAY_TO_FRIDAY)).toEqual(
        performanceEach(fleet, revenues, from, to, MONDAY_TO_FRIDAY),
      );
    }
  });

  it("still counts cash taken on a day the motorcycle was not expected to work", () => {
    const result = performanceOver(
      [bike(1, "2026-01-01", "2026-09-09")],
      indexRevenues([takings(1, SATURDAY, 2000), takings(1, FRIDAY, 1000)]),
      MONDAY,
      SUNDAY,
      MONDAY_TO_FRIDAY,
    );
    // Saturday is not a working day; Friday is after it left the fleet.
    expect(result.actual).toBe(3000);
    expect(result.operableDays).toBe(3);
  });
});
