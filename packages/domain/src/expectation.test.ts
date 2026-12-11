import { describe, expect, it } from "vitest";
import {
  DayKind,
  StandDownReason,
  buildCalendar,
  dayKindOn,
  driverOnDutyOn,
  dueWeekdays,
  expectationOf,
  owesTarget,
  periodCovering,
  termsOn,
  weekKindsOf,
} from "./expectation";
import { computePerformance } from "./performance";
import { MONDAY_TO_FRIDAY, MONDAY_TO_SATURDAY } from "./operating-terms";
import { toBusinessDay } from "./calendar/business-day";
import { bike, calendarOf, period, takings, weekFrom } from "./test/performance";

const day = toBusinessDay;
// Reference week: Monday 7 to Sunday 13 September 2026.
const MONDAY = day("2026-09-07");
const TUESDAY = day("2026-09-08");
const SATURDAY = day("2026-09-12");
const SUNDAY = day("2026-09-13");

describe("expectationOf, in the rule's order", () => {
  it("1. owes nothing outside the service dates, and lists nothing", () => {
    const fleet = [bike(1, "2026-09-08", "2026-09-10")];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY);
    expect(expectationOf(calendar, "bike-1", MONDAY)).toEqual({ kind: "OUT_OF_SERVICE" });
    expect(expectationOf(calendar, "bike-1", TUESDAY).kind).toBe("DUE");
    expect(expectationOf(calendar, "bike-1", day("2026-09-10")).kind).toBe("DUE");
    expect(expectationOf(calendar, "bike-1", day("2026-09-11"))).toEqual({
      kind: "OUT_OF_SERVICE",
    });
    const never = calendarOf([bike(2, null)], MONDAY_TO_FRIDAY);
    expect(expectationOf(never, "bike-2", MONDAY)).toEqual({ kind: "OUT_OF_SERVICE" });
  });

  it("2. stands a motorcycle down inside its period, both ends included, before any weekday", () => {
    const fleet = [
      bike(1, "2026-01-01", null, {
        standDowns: [{ ...period("2026-09-08", "2026-09-12"), reason: StandDownReason.REPAIR }],
      }),
    ];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY);
    expect(expectationOf(calendar, "bike-1", MONDAY).kind).toBe("DUE");
    expect(expectationOf(calendar, "bike-1", TUESDAY)).toEqual({
      kind: "STOOD_DOWN",
      reason: "REPAIR",
      since: "2026-09-08",
      until: "2026-09-12",
      dayKind: "DUE",
      target: 6000,
    });
    // A Saturday at the garage is still at the garage, and says what it would
    // otherwise have been: the driver's day, which owed nothing either way.
    expect(expectationOf(calendar, "bike-1", SATURDAY)).toMatchObject({
      kind: "STOOD_DOWN",
      dayKind: "DRIVER",
    });
    expect(expectationOf(calendar, "bike-1", SUNDAY)).toEqual({ kind: "DRIVER" });
  });

  it("2. keeps an open stand-down running until someone ends it", () => {
    const fleet = [
      bike(1, "2026-01-01", null, {
        standDowns: [{ ...period("2026-09-08"), reason: StandDownReason.PAPERS }],
      }),
    ];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY);
    expect(expectationOf(calendar, "bike-1", day("2027-03-01"))).toMatchObject({
      kind: "STOOD_DOWN",
      reason: "PAPERS",
      until: null,
    });
  });

  it("3. owes nothing on the driver's day or a rest day of the week in force", () => {
    const rest = weekFrom("2000-01-01", MONDAY_TO_FRIDAY);
    const withRest = {
      ...rest,
      kinds: rest.kinds.map((kind, weekday) =>
        weekday === 0 ? DayKind.REST : kind,
      ) as unknown as typeof rest.kinds,
    };
    const calendar = calendarOf([bike(1, "2026-01-01")], [withRest]);
    expect(expectationOf(calendar, "bike-1", SATURDAY)).toEqual({ kind: "DRIVER" });
    expect(expectationOf(calendar, "bike-1", SUNDAY)).toEqual({ kind: "REST" });
  });

  it("4. counts a day with nobody on the motorcycle as no driver, at that day's target", () => {
    const fleet = [
      bike(1, "2026-01-01", null, {
        rides: [{ ...period("2026-01-01", "2026-09-07"), driverId: "ada" }],
      }),
    ];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY);
    expect(expectationOf(calendar, "bike-1", MONDAY)).toMatchObject({
      kind: "DUE",
      driverId: "ada",
    });
    expect(expectationOf(calendar, "bike-1", TUESDAY)).toEqual({ kind: "NO_DRIVER", target: 6000 });
  });

  it("4. counts a day whose rider is suspended as no driver, both ends of the suspension included", () => {
    const fleet = [bike(1, "2026-01-01")];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY, [
      { ...period("2026-09-08", "2026-09-09"), driverId: "driver-1" },
    ]);
    expect(expectationOf(calendar, "bike-1", MONDAY).kind).toBe("DUE");
    expect(expectationOf(calendar, "bike-1", TUESDAY).kind).toBe("NO_DRIVER");
    expect(expectationOf(calendar, "bike-1", day("2026-09-09")).kind).toBe("NO_DRIVER");
    expect(expectationOf(calendar, "bike-1", day("2026-09-10")).kind).toBe("DUE");
    expect(driverOnDutyOn(calendar, "bike-1", TUESDAY)).toBeNull();
    // Another driver's suspension is not this one's.
    const other = calendarOf(fleet, MONDAY_TO_FRIDAY, [
      { ...period("2026-09-08"), driverId: "someone-else" },
    ]);
    expect(expectationOf(other, "bike-1", TUESDAY).kind).toBe("DUE");
  });

  it("5. otherwise owes the day, at the terms in force and to the rider on duty", () => {
    const calendar = calendarOf([bike(1, "2026-01-01")], MONDAY_TO_FRIDAY);
    expect(expectationOf(calendar, "bike-1", MONDAY)).toEqual({
      kind: "DUE",
      target: 6000,
      maintenanceShare: 1000,
      driverId: "driver-1",
    });
  });
});

describe("periods that change within a range", () => {
  it("follows the week in force, a new one from its first day, the first one before them all", () => {
    const weeks = [
      weekFrom("2026-09-09", MONDAY_TO_SATURDAY),
      weekFrom("2026-09-01", MONDAY_TO_FRIDAY),
    ];
    const calendar = calendarOf([bike(1, "2020-01-01")], weeks);
    expect(dayKindOn(calendar, day("2026-09-05"))).toBe("DRIVER");
    expect(dayKindOn(calendar, day("2026-09-12"))).toBe("DUE");
    // Before the first week, the first week speaks.
    expect(dayKindOn(calendar, day("2025-06-07"))).toBe("DRIVER");
    expect(dayKindOn(calendar, day("2025-06-06"))).toBe("DUE");
  });

  it("asks each day for the target in force on it, and before the first terms for those", () => {
    const fleet = [
      bike(1, "2026-01-01", null, {
        terms: [
          { startsOn: day("2026-09-09"), dailyTarget: 7000, maintenanceShare: 1500 },
          { startsOn: day("2026-03-01"), dailyTarget: 6000, maintenanceShare: 1000 },
        ],
      }),
    ];
    const calendar = calendarOf(fleet, MONDAY_TO_FRIDAY);
    expect(termsOn(calendar, "bike-1", day("2026-09-08")).dailyTarget).toBe(6000);
    expect(termsOn(calendar, "bike-1", day("2026-09-09")).dailyTarget).toBe(7000);
    expect(termsOn(calendar, "bike-1", day("2026-02-02")).dailyTarget).toBe(6000);
    // An unrecorded week across the change is asked for each day's target.
    const week = computePerformance(fleet, [], MONDAY, day("2026-09-11"), calendar);
    expect(week.grossTarget).toBe(2 * 6000 + 3 * 7000);
  });

  it("finds the one period covering a day among many, both ends included", () => {
    const periods = [
      period("2026-01-01", "2026-01-31"),
      period("2026-03-01", "2026-03-01"),
      period("2026-05-01"),
    ];
    expect(periodCovering(periods, day("2025-12-31"))).toBeUndefined();
    expect(periodCovering(periods, day("2026-01-31"))).toBe(periods[0]);
    expect(periodCovering(periods, day("2026-02-01"))).toBeUndefined();
    expect(periodCovering(periods, day("2026-03-01"))).toBe(periods[1]);
    expect(periodCovering(periods, day("2026-03-02"))).toBeUndefined();
    expect(periodCovering(periods, day("2031-01-01"))).toBe(periods[2]);
    expect(periodCovering([], day("2026-01-01"))).toBeUndefined();
  });
});

describe("what a day counts for in the figures", () => {
  it("owes the target on a due day, a day with no driver, and a due day stood down", () => {
    expect(owesTarget({ kind: "DUE", target: 1, maintenanceShare: 0, driverId: "x" })).toBe(true);
    expect(owesTarget({ kind: "NO_DRIVER", target: 1 })).toBe(true);
    const standDown = {
      kind: "STOOD_DOWN",
      reason: "REPAIR",
      since: MONDAY,
      until: null,
      target: 1,
    } as const;
    expect(owesTarget({ ...standDown, dayKind: "DUE" })).toBe(true);
    expect(owesTarget({ ...standDown, dayKind: "REST" })).toBe(false);
    expect(owesTarget({ kind: "DRIVER" })).toBe(false);
    expect(owesTarget({ kind: "REST" })).toBe(false);
    expect(owesTarget({ kind: "OUT_OF_SERVICE" })).toBe(false);
  });

  it("takes a stood-down week out of the target, under its reason, and counts a Saturday not at all", () => {
    const fleet = [
      bike(1, "2026-01-01", null, {
        standDowns: [{ ...period("2026-09-08"), reason: StandDownReason.REPAIR }],
      }),
    ];
    const week = computePerformance(fleet, [], MONDAY, SUNDAY, calendarOf(fleet, MONDAY_TO_FRIDAY));
    expect(week.operableDays).toBe(5);
    expect(week.unrecordedDays).toBe(1);
    expect(week.plannedStandDownDays).toBe(4);
    expect(week.grossTarget).toBe(30_000);
    expect(week.adjustedTarget).toBe(6000);
    expect(week.plannedStandDownsByReason).toEqual([
      { reason: "REPAIR", days: 4, forgoneRevenue: 24_000 },
    ]);
    expect(week.lossesByReason).toEqual([]);
  });

  it("counts a day with nobody on duty as lost, not as a gap in the record", () => {
    const fleet = [bike(1, "2026-01-01", null, { rides: [] })];
    const day1 = computePerformance(fleet, [], MONDAY, MONDAY, calendarOf(fleet, MONDAY_TO_FRIDAY));
    expect(day1).toMatchObject({ daysLost: 1, unrecordedDays: 0, adjustedTarget: 6000, actual: 0 });
    expect(day1.lossesByReason).toEqual([{ reason: "NO_DRIVER", days: 1, forgoneRevenue: 6000 }]);
  });

  it("lets a recorded day win over what the day was inferred to be", () => {
    // Takings recorded on a day the motorcycle was declared at the garage are
    // judged by their row: recorded rows are never read as something else.
    const fleet = [
      bike(1, "2026-01-01", null, {
        standDowns: [{ ...period("2026-09-07"), reason: StandDownReason.REPAIR }],
      }),
    ];
    const worked = computePerformance(
      fleet,
      [takings(1, "2026-09-07", 6000)],
      MONDAY,
      MONDAY,
      calendarOf(fleet, MONDAY_TO_FRIDAY),
    );
    expect(worked).toMatchObject({ daysWorked: 1, plannedStandDownDays: 0, actual: 6000 });
    // On a day that owed nothing, what came in is cash and nothing more.
    const saturday = computePerformance(
      fleet,
      [takings(1, "2026-09-12", 4000)],
      SATURDAY,
      SATURDAY,
      calendarOf(fleet, MONDAY_TO_FRIDAY),
    );
    expect(saturday).toMatchObject({ operableDays: 0, actual: 4000, grossTarget: 0 });
  });
});

describe("buildCalendar", () => {
  it("refuses to read a database with no week", () => {
    expect(() => buildCalendar({ weeks: [], motorcycles: [], suspensions: [] })).toThrow(
      /No working week/,
    );
  });

  it("reads a stored week's columns into the kinds, Sunday first", () => {
    expect(
      weekKindsOf({
        sunday: "REST",
        monday: "DUE",
        tuesday: "DUE",
        wednesday: "DUE",
        thursday: "DUE",
        friday: "DUE",
        saturday: "DRIVER",
      }),
    ).toEqual(["REST", "DUE", "DUE", "DUE", "DUE", "DUE", "DRIVER"]);
  });

  it("reads several suspensions of one driver, in whatever order they came", () => {
    const calendar = calendarOf([bike(1, "2026-01-01")], MONDAY_TO_FRIDAY, [
      { ...period("2026-09-10", "2026-09-10"), driverId: "driver-1" },
      { ...period("2026-09-08", "2026-09-08"), driverId: "driver-1" },
    ]);
    expect(expectationOf(calendar, "bike-1", TUESDAY).kind).toBe("NO_DRIVER");
    expect(expectationOf(calendar, "bike-1", day("2026-09-09")).kind).toBe("DUE");
    expect(expectationOf(calendar, "bike-1", day("2026-09-10")).kind).toBe("NO_DRIVER");
  });

  it("says which weekdays a week makes due", () => {
    expect(dueWeekdays(weekFrom("2000-01-01", MONDAY_TO_SATURDAY).kinds)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("refuses to judge a motorcycle with no terms", () => {
    const calendar = calendarOf([bike(1, "2026-01-01", null, { terms: [] })], MONDAY_TO_FRIDAY);
    expect(() => expectationOf(calendar, "bike-1", MONDAY)).toThrow(/no terms/);
  });

  it("refuses to answer for a motorcycle it was not given", () => {
    expect(() => expectationOf(calendarOf([], MONDAY_TO_FRIDAY), "bike-9", MONDAY)).toThrow(
      /not read for motorcycle bike-9/,
    );
  });
});
