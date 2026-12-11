import { describe, expect, it } from "vitest";
import {
  EXAMPLE_TERMS,
  ExpenseCategory,
  addDays,
  dayOfWeek,
  isWorkingDay,
  toBusinessDay,
} from "@mtm/domain";
import {
  type DemoHistory,
  HISTORY,
  SHORTFALL_REASONS,
  planReplay,
  planTakings,
  plannedBalances,
  replayCalendar,
  takingFor,
} from "../../scripts/demo/plan";

/**
 * The demo books, judged before they are written.
 *
 * `scripts/demo/plan.ts` is pure, so nothing here touches the database the
 * rest of this suite shares. The terms are the ones the history was written
 * against, named rather than read from `OPERATION`: a deployment that edits its
 * own terms has not changed what these figures were shares of.
 */
const TERMS = {
  workingDays: EXAMPLE_TERMS.pegged.workingDays,
  dailyTarget: EXAMPLE_TERMS.pegged.defaultDailyTarget,
  maintenanceShare: EXAMPLE_TERMS.pegged.defaultMaintenanceShare,
};

// Ten days from a Monday: offset 9 is the Wednesday of the second week.
const SMALL: DemoHistory = {
  weekdayOfDayZero: 1,
  spanDays: 10,
  fleet: [
    { number: 1, acquiredOffset: 0, inServiceOffset: 1, price: 500_000 },
    { number: 2, acquiredOffset: 2, inServiceOffset: 3, price: 400_000 },
    { number: 3, acquiredOffset: 2, inServiceOffset: 3, price: 400_000 },
  ],
  takings: [
    { offset: 0, motorcycle: 1, share: 100 }, // the day before it entered service
    { offset: 1, motorcycle: 1, share: 100 },
    { offset: 2, motorcycle: 2, share: 100 }, // the day before it entered service
    { offset: 3, motorcycle: 1, share: 85 },
    { offset: 4, motorcycle: 2, share: 50 },
    { offset: 5, motorcycle: 1, share: 100 }, // a Saturday
  ],
  expenses: [],
  contributions: [],
};

const SATURDAY = toBusinessDay("2026-09-19");
const WEDNESDAY_BEFORE = toBusinessDay("2026-09-16");

describe("the replay calendar", () => {
  it("ends on the latest day before today that has the last offset's weekday", () => {
    const calendar = replayCalendar(SMALL, SATURDAY);
    expect(calendar.end).toBe(WEDNESDAY_BEFORE);
    expect(calendar.dayAt(9)).toBe(WEDNESDAY_BEFORE);
    expect(calendar.dayAt(0)).toBe("2026-09-07");
    expect(calendar.beforeEnd(7)).toBe("2026-09-09");
  });

  it("ends yesterday when yesterday has that weekday, and never today", () => {
    expect(replayCalendar(SMALL, toBusinessDay("2026-09-17")).end).toBe(WEDNESDAY_BEFORE);
    expect(replayCalendar(SMALL, WEDNESDAY_BEFORE).end).toBe("2026-09-09");
  });

  it("keeps every offset on the weekday it happened on", () => {
    const history = HISTORY;
    const calendar = replayCalendar(history, SATURDAY);
    for (let offset = 0; offset < history.spanDays; offset += 1) {
      expect(dayOfWeek(calendar.dayAt(offset))).toBe((history.weekdayOfDayZero + offset) % 7);
    }
  });
});

describe("a share of a usual day", () => {
  it("is a full day with no reason at a hundred percent", () => {
    expect(takingFor(100, TERMS.dailyTarget, 3)).toEqual({
      amount: TERMS.dailyTarget,
      type: "FULL_DAY",
      reason: null,
    });
  });

  it("is a half day up to fifty percent and a partial day above, each with a reason", () => {
    expect(takingFor(50, TERMS.dailyTarget, 0)).toEqual({
      amount: 3000,
      type: "HALF_DAY",
      reason: "RAIN",
    });
    expect(takingFor(85, TERMS.dailyTarget, 1)).toEqual({
      amount: 5100,
      type: "PARTIAL",
      reason: "BREAKDOWN",
    });
  });

  it("rounds the amount to a hundred", () => {
    expect(takingFor(33, TERMS.dailyTarget, 0).amount).toBe(2000);
    expect(takingFor(85, 6050, 0).amount).toBe(5100);
  });

  it("records nothing collected as a day without revenue, which the services require", () => {
    expect(takingFor(0, TERMS.dailyTarget, 0)).toEqual({ amount: 0, type: "NONE", reason: "RAIN" });
  });

  it("gives the reasons in turn", () => {
    const reasons = Array.from(
      { length: 7 },
      (_, index) => takingFor(50, TERMS.dailyTarget, index).reason,
    );
    expect(reasons).toEqual([...SHORTFALL_REASONS, SHORTFALL_REASONS[0], SHORTFALL_REASONS[1]]);
  });
});

describe("the takings plan", () => {
  const plan = planTakings(SMALL, replayCalendar(SMALL, SATURDAY), SATURDAY, TERMS);
  const of = (motorcycle: number) => plan.takings.filter((one) => one.motorcycle === motorcycle);

  it("drops a record dated before its motorcycle entered service or on a day off", () => {
    expect(plan.dropped).toEqual([
      { offset: 0, motorcycle: 1, share: 100, why: "BEFORE_SERVICE" },
      { offset: 2, motorcycle: 2, share: 100, why: "BEFORE_SERVICE" },
      { offset: 5, motorcycle: 1, share: 100, why: "NON_WORKING_DAY" },
    ]);
  });

  it("keeps what the history recorded and fills every other working day in service", () => {
    expect(of(1).map((one) => [one.day, one.amount, one.fromHistory])).toEqual([
      ["2026-09-08", TERMS.dailyTarget, true],
      ["2026-09-09", TERMS.dailyTarget, false],
      ["2026-09-10", 5100, true],
      ["2026-09-11", TERMS.dailyTarget, false],
      ["2026-09-14", TERMS.dailyTarget, false],
      ["2026-09-15", TERMS.dailyTarget, false],
      ["2026-09-16", TERMS.dailyTarget, false],
      // Past the end of the history: the fleet did not stop riding there.
      ["2026-09-17", TERMS.dailyTarget, false],
      ["2026-09-18", TERMS.dailyTarget, false],
    ]);
    expect(of(2)[0]).toMatchObject({ day: "2026-09-10", type: "FULL_DAY", fromHistory: false });
    expect(of(2)[1]).toMatchObject({ day: "2026-09-11", type: "HALF_DAY", amount: 3000 });
  });

  it("gives each short day the next reason, oldest first", () => {
    const short = plan.takings.filter((one) => one.reason);
    expect(short.map((one) => [one.day, one.reason])).toEqual([
      ["2026-09-10", "RAIN"],
      ["2026-09-11", "BREAKDOWN"],
    ]);
  });

  it("leaves the last two working days unrecorded past the second motorcycle", () => {
    expect(of(3).map((one) => one.day)).toEqual([
      "2026-09-10",
      "2026-09-11",
      "2026-09-14",
      "2026-09-15",
      "2026-09-16",
    ]);
    expect(plan.leftUnrecorded).toBe(2);
  });

  it("drops a record, and fills no day, while its motorcycle is off the road", () => {
    const standingDown = planTakings(SMALL, replayCalendar(SMALL, SATURDAY), SATURDAY, TERMS, {
      motorcycle: 2,
      from: toBusinessDay("2026-09-11"),
    });
    expect(standingDown.dropped).toContainEqual({
      offset: 4,
      motorcycle: 2,
      share: 50,
      why: "STOOD_DOWN",
    });
    expect(
      standingDown.takings.filter((one) => one.motorcycle === 2).map((one) => one.day),
    ).toEqual(["2026-09-10"]);
  });

  it("keeps a record the history holds for one of those days", () => {
    const thursday = toBusinessDay("2026-09-17");
    const history = {
      ...SMALL,
      takings: [...SMALL.takings, { offset: 9, motorcycle: 3, share: 100 }],
    };
    const late = planTakings(history, replayCalendar(history, thursday), thursday, TERMS);
    const third = late.takings.filter((one) => one.motorcycle === 3).map((one) => one.day);
    expect(third.at(-1)).toBe(WEDNESDAY_BEFORE);
    // Thursday for the third motorcycle, and nothing else: Wednesday is on record.
    expect(late.leftUnrecorded).toBe(1);
  });
});

describe("the committed history", () => {
  // The module reads `history.json` without checking it: a committed file
  // is judged once, here, not on every run. A regenerated file that the replay
  // could not use fails this suite. That the file is its generator's output
  // and nothing else is `demo-history.test.ts`.
  const { spanDays, fleet, takings, expenses, contributions } = HISTORY;
  const numbers = fleet.map((bike) => bike.number);
  const inSpan = (offset: number) => Number.isInteger(offset) && offset >= 0 && offset < spanDays;

  it("names its takings", () => {
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6]);
    expect(takings.length).toBeGreaterThan(0);
    for (const taking of takings) {
      expect(Object.keys(taking)).toEqual(["offset", "motorcycle", "share"]);
    }
  });

  it("dates everything inside its span, on a weekday that exists", () => {
    expect(HISTORY.weekdayOfDayZero).toBeGreaterThanOrEqual(0);
    expect(HISTORY.weekdayOfDayZero).toBeLessThanOrEqual(6);
    const offsets = [
      ...fleet.flatMap((bike) => [bike.acquiredOffset, bike.inServiceOffset]),
      ...takings.map((taking) => taking.offset),
      ...expenses.map((expense) => expense.offset),
      ...contributions.map((contribution) => contribution.offset),
    ];
    expect(offsets.filter((offset) => !inSpan(offset))).toEqual([]);
  });

  it("buys a motorcycle before it rides, and numbers each once", () => {
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(fleet.filter((bike) => bike.inServiceOffset < bike.acquiredOffset)).toEqual([]);
    expect(fleet.filter((bike) => !(bike.price > 0))).toEqual([]);
  });

  it("holds one record per motorcycle and day, for motorcycles of this fleet", () => {
    // One live revenue per motorcycle and day: the database refuses a second.
    const keys = takings.map((taking) => `${taking.offset}:${taking.motorcycle}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(takings.filter((taking) => !numbers.includes(taking.motorcycle))).toEqual([]);
    expect(takings.filter((taking) => !(taking.share >= 0))).toEqual([]);
  });

  it("books costs the services accept, and never a purchase or an advance", () => {
    // The purchase is the motorcycle's price; booked twice it would leave the
    // cash box twice. The services refuse a driver advance booked as a cost.
    const accepted = Object.values(ExpenseCategory).filter(
      (category) => category !== "ACQUISITION" && category !== "DRIVER_ADVANCE",
    );
    expect(expenses.filter((expense) => !accepted.includes(expense.category))).toEqual([]);
    expect(expenses.filter((expense) => !(expense.amount > 0))).toEqual([]);
    expect(
      expenses.filter(
        (expense) => expense.motorcycle !== null && !numbers.includes(expense.motorcycle),
      ),
    ).toEqual([]);
    expect(contributions.filter((contribution) => !(contribution.amount > 0))).toEqual([]);
  });
});

describe("the demo books", () => {
  const history = HISTORY;
  // A week of todays: the tail past the end of the history is one to seven days long.
  const week = Array.from({ length: 7 }, (_, index) => addDays(toBusinessDay("2026-09-14"), index));

  it("drops the same source records whatever the day, and has some of each kind to drop", () => {
    // Counted from the history itself, by the two rules the replay applies in
    // turn, so a regenerated history needs no figure changed here.
    const inServiceFrom = new Map(history.fleet.map((bike) => [bike.number, bike.inServiceOffset]));
    const early = history.takings.filter(
      (taking) => taking.offset < inServiceFrom.get(taking.motorcycle)!,
    );
    const onRestDays = history.takings.filter(
      (taking) =>
        !early.includes(taking) &&
        !TERMS.workingDays.some(
          (weekday) => weekday === (history.weekdayOfDayZero + taking.offset) % 7,
        ),
    );
    expect(early.length).toBeGreaterThan(0);
    expect(onRestDays.length).toBeGreaterThan(0);
    for (const today of week) {
      const { dropped } = planReplay(history, today, TERMS);
      expect(dropped.filter((one) => one.why === "BEFORE_SERVICE")).toHaveLength(early.length);
      expect(dropped.filter((one) => one.why === "NON_WORKING_DAY")).toHaveLength(
        onRestDays.length,
      );
    }
  });

  it("is the same plan for the same day: nothing is drawn at random", () => {
    expect(JSON.stringify(planReplay(history, SATURDAY, TERMS))).toBe(
      JSON.stringify(planReplay(history, SATURDAY, TERMS)),
    );
  });

  it.each(week)("dates nothing after %s but a due date", (today) => {
    const plan = planReplay(history, today, TERMS);
    const days = [
      ...plan.motorcycles.flatMap((one) => [one.acquiredOn, one.enteredServiceOn]),
      ...plan.drivers.flatMap((one) => [one.joinedOn, one.leftOn ?? one.joinedOn]),
      ...plan.assignments.map((one) => one.startsOn),
      ...plan.takings.map((one) => one.day),
      ...plan.expenses.map((one) => one.day),
      ...plan.contributions.map((one) => one.day),
      ...plan.debts.flatMap((one) => [one.contractedOn, ...one.repayments.map((paid) => paid.day)]),
      ...plan.transfers.map((one) => one.day),
      ...plan.adjustments.map((one) => one.day),
      ...plan.standDowns.map((one) => one.from),
      ...plan.suspensions.map((one) => one.from),
    ];
    expect(days.filter((day) => day > today || day < plan.calendar.dayAt(0))).toEqual([]);
  });

  it.each(week)("records each motorcycle once a working day, in service, as of %s", (today) => {
    const plan = planReplay(history, today, TERMS);
    const enteredService = new Map(
      plan.motorcycles.map((one) => [one.number, one.enteredServiceOn]),
    );
    const keys = new Set<string>();
    for (const taking of plan.takings) {
      expect(isWorkingDay(taking.day, TERMS.workingDays)).toBe(true);
      expect(taking.day >= enteredService.get(taking.motorcycle)!).toBe(true);
      keys.add(`${taking.day}:${taking.motorcycle}`);
    }
    expect(keys.size).toBe(plan.takings.length);
    expect(plan.leftUnrecorded).toBeGreaterThan(0);
  });

  it.each(week)(
    "asks no takings of the motorcycle at the garage from its first day, as of %s",
    (today) => {
      const plan = planReplay(history, today, TERMS);
      expect(plan.standDowns).toHaveLength(1);
      const [standDown] = plan.standDowns;
      const motorcycle = plan.motorcycles.find((one) => one.number === standDown!.motorcycle)!;
      expect(standDown!.from >= motorcycle.acquiredOn).toBe(true);
      expect(
        plan.takings.filter(
          (one) => one.motorcycle === standDown!.motorcycle && one.day >= standDown!.from,
        ),
      ).toEqual([]);
    },
  );

  it("suspends a driver who is with the fleet, from after they joined", () => {
    const plan = planReplay(history, SATURDAY, TERMS);
    for (const suspension of plan.suspensions) {
      const driver = plan.drivers.find((one) => one.name === suspension.driver)!;
      expect(driver.status).toBe("ACTIVE");
      expect(driver.joinedOn <= suspension.from).toBe(true);
    }
  });

  it("puts a rider on a motorcycle from the day it entered service, not before", () => {
    const plan = planReplay(history, SATURDAY, TERMS);
    for (const assignment of plan.assignments) {
      const motorcycle = plan.motorcycles.find((one) => one.number === assignment.motorcycle)!;
      const driver = plan.drivers.find((one) => one.name === assignment.driver)!;
      expect(assignment.startsOn).toBe(motorcycle.enteredServiceOn);
      expect(driver.joinedOn <= assignment.startsOn).toBe(true);
    }
  });

  it.each(week)("never ends a day with an account overdrawn, as of %s", (today) => {
    const { closing, firstOverdraft } = plannedBalances(planReplay(history, today, TERMS), TERMS);
    expect(firstOverdraft).toBeNull();
    expect(closing.cash).toBeGreaterThan(0);
    expect(closing.maintenanceFund).toBeGreaterThan(0);
  });

  it("pays its own way: the capital the history holds is what keeps the cash box above zero", () => {
    const plan = planReplay(history, SATURDAY, TERMS);
    // The one contribution the plan adds is not what the books stand on.
    const asGenerated = {
      ...plan,
      contributions: plan.contributions.filter((one) => !one.purpose),
    };
    expect(asGenerated.contributions).toHaveLength(history.contributions.length);
    expect(plannedBalances(asGenerated, TERMS).firstOverdraft).toBeNull();
    // Without the partners' capital the first purchase overdraws the cash box,
    // and the sum says so on that day: the check above is not passing unseen.
    const firstPurchase = plan.motorcycles.map((one) => one.acquiredOn).toSorted()[0]!;
    const unfunded = plannedBalances({ ...plan, contributions: [] }, TERMS).firstOverdraft;
    expect(unfunded).toMatchObject({ day: firstPurchase });
    expect(unfunded!.cash).toBeLessThan(0);
  });

  it("books every purchase, so the capital received is what bought the fleet", () => {
    const plan = planReplay(history, SATURDAY, TERMS);
    const purchases = plan.expenses.filter((one) => one.category === "ACQUISITION");
    expect(purchases.map((one) => [one.motorcycle, one.amount, one.day])).toEqual(
      plan.motorcycles.map((one) => [one.number, one.purchasePrice, one.acquiredOn]),
    );
    expect(purchases.every((one) => one.account === "CASH")).toBe(true);
  });
});
