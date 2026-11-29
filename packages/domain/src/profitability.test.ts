import { describe, expect, it } from "vitest";
import {
  computeCapitalSummary,
  operatingResult,
  partnerPosition,
  returnDirection,
} from "./capital";
import { computeMotorcycleProfitability, fleetRecovery } from "./profitability";
import { addDays } from "./calendar/arithmetic";
import { toBusinessDay } from "./calendar/business-day";

// A motorcycle bought for 590,000 on 6 December 2025,
// entered service on 29 December after three weeks of paperwork.
type MotorcycleForProfitability = Parameters<typeof computeMotorcycleProfitability>[0];

const FIRST_BIKE: MotorcycleForProfitability = {
  id: "bike-1",
  number: 1,
  make: "EZE",
  purchasePrice: 590_000,
  enteredServiceOn: toBusinessDay("2025-12-29"),
};

/** Weekly net earnings, one entry per week from a given start. */
const weeklyRevenue = (weeks: number, from: string, perWeek = 25_000) =>
  Array.from({ length: weeks }, (_, index) => ({
    day: addDays(toBusinessDay(from), index * 7),
    amount: perWeek,
  }));

describe("launch investment versus operating cost", () => {
  it("treats everything spent before entry into service as investment", () => {
    // Registration, insurance, vest, helmet, plate, first tank: everything
    // preceding the first working day is part of the launch cost.
    const costs = [
      { day: toBusinessDay("2025-12-08"), amount: 74_000 },
      { day: toBusinessDay("2025-12-26"), amount: 73_000 },
      { day: toBusinessDay("2025-12-28"), amount: 8000 },
    ];
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      [],
      costs,
      toBusinessDay("2026-01-05"),
    );
    expect(result.launchInvestment).toBe(745_000);
    expect(result.operatingCosts).toBe(0);
  });

  it("treats everything spent afterwards as an operating cost", () => {
    const costs = [
      { day: toBusinessDay("2026-01-13"), amount: 6500 },
      { day: toBusinessDay("2026-02-04"), amount: 20_000 },
    ];
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      [],
      costs,
      toBusinessDay("2026-03-01"),
    );
    expect(result.launchInvestment).toBe(590_000);
    expect(result.operatingCosts).toBe(26_500);
  });

  it("treats every cost as launch while the motorcycle is not yet in service", () => {
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, enteredServiceOn: null },
      [],
      [{ day: toBusinessDay("2026-01-13"), amount: 10_000 }],
      toBusinessDay("2026-03-01"),
    );
    expect(result.launchInvestment).toBe(600_000);
    expect(result.operatingCosts).toBe(0);
    expect(result.weeklyPace).toBeNull();
  });
});

describe("recovery of the launch investment", () => {
  it("reports a motorcycle not yet recovered and projects the time left", () => {
    // 20 weeks at 25,000 net is 500,000 against a 590,000 launch: from
    // Monday 29 December through Sunday 17 May.
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      weeklyRevenue(20, "2025-12-29"),
      [],
      toBusinessDay("2026-05-17"),
    );
    expect(result.cumulativeRevenue).toBe(500_000);
    expect(result.hasRecovered).toBe(false);
    expect(result.recoveredOn).toBeNull();
    expect(result.remainingToRecover).toBe(90_000);
    expect(result.recoveryRate).toBeCloseTo(84.7, 0);
    expect(result.weeklyPace).toBe(25_000);
    expect(result.estimatedWeeksLeft).toBe(4);
  });

  it("counts the day it entered service and the day reported on in its weeks", () => {
    // Monday to Sunday is one week on the road. Counted as the six days
    // between the two dates, it was less than a week and had no pace at all;
    // a day later it would have read 25,000 over six sevenths of a week.
    const week = computeMotorcycleProfitability(
      FIRST_BIKE,
      [{ day: toBusinessDay("2025-12-29"), amount: 25_000 }],
      [],
      toBusinessDay("2026-01-04"),
    );
    expect(week.weeklyPace).toBe(25_000);

    const twoWeeksLessADay = computeMotorcycleProfitability(
      FIRST_BIKE,
      [{ day: toBusinessDay("2025-12-29"), amount: 26_000 }],
      [],
      toBusinessDay("2026-01-10"),
    );
    // 13 days on the road: 26,000 over 13/7 weeks.
    expect(twoWeeksLessADay.weeklyPace).toBe(14_000);
  });

  it("measures the pace of a motorcycle on the road before the books from their first day", () => {
    // On the road since 29 December; the books open on Monday 5 January, and
    // hold one week of it, worth 25,000 — not 25,000 over two weeks.
    const asOf = toBusinessDay("2026-01-11");
    const takings = [{ day: toBusinessDay("2026-01-05"), amount: 25_000 }];
    const books = toBusinessDay("2026-01-05");
    expect(
      computeMotorcycleProfitability(FIRST_BIKE, takings, [], asOf, null, books).weeklyPace,
    ).toBe(25_000);
    expect(computeMotorcycleProfitability(FIRST_BIKE, takings, [], asOf).weeklyPace).toBe(12_500);
    // Books opened before it took the road change nothing.
    const before = toBusinessDay("2025-12-01");
    expect(
      computeMotorcycleProfitability(FIRST_BIKE, takings, [], asOf, null, before).weeklyPace,
    ).toBe(12_500);
  });
});

describe("a motorcycle on the road before the books", () => {
  const books = toBusinessDay("2026-06-01");
  const asOf = toBusinessDay("2026-06-28");
  const takings = weeklyRevenue(4, "2026-06-01");

  it("starts from what it had paid back by their first day", () => {
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, recoveredBeforeBooks: 400_000 },
      takings,
      [],
      asOf,
      null,
      books,
    );
    expect(result.recoveredBeforeBooks).toBe(400_000);
    expect(result.remainingToRecover).toBe(590_000 - 400_000 - 100_000);
    expect(result.recoveryRate).toBeCloseTo((500_000 / 590_000) * 100, 1);
    // Its pace is the books' four weeks, and what is left is paid at it.
    expect(result.weeklyPace).toBe(25_000);
    expect(result.estimatedWeeksLeft).toBe(4);
    expect(result.hasRecovered).toBe(false);
  });

  it("is paid back on the day the books carry it past its launch", () => {
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, recoveredBeforeBooks: 540_000 },
      takings,
      [],
      asOf,
      null,
      books,
    );
    expect(result.hasRecovered).toBe(true);
    // 540,000 + 25,000 + 25,000: the second week's takings.
    expect(result.recoveredOn).toBe("2026-06-08");
  });

  it("is paid back on no day the books can name when it was before them", () => {
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, recoveredBeforeBooks: 600_000 },
      takings,
      [],
      asOf,
      null,
      books,
    );
    expect(result.hasRecovered).toBe(true);
    expect(result.recoveredOn).toBeNull();
    expect(result.remainingToRecover).toBe(0);
  });

  it("counts nothing paid back before the books for a motorcycle put on the road within them", () => {
    // Books open in December, before it took the road: they hold all it earned.
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, recoveredBeforeBooks: 400_000 },
      takings,
      [],
      asOf,
      null,
      toBusinessDay("2025-12-01"),
    );
    expect(result.recoveredBeforeBooks).toBe(0);
    expect(result.remainingToRecover).toBe(590_000 - 100_000);
  });

  it("dates the day the launch is paid back", () => {
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      weeklyRevenue(30, "2025-12-29"),
      [],
      toBusinessDay("2026-07-27"),
    );
    expect(result.hasRecovered).toBe(true);
    expect(result.remainingToRecover).toBe(0);
    // 590,000 / 25,000 = 23.6, so the 24th weekly payment crosses the line.
    expect(result.recoveredOn).toBe("2026-06-08");
    expect(result.estimatedWeeksLeft).toBeNull();
    expect(result.recoveryRate).toBe(100);
  });

  it("pushes break-even back when repairs weigh in", () => {
    // A motorcycle heavy on parts takes longer to pay back at identical
    // revenue: that is exactly what comparing motorcycles should reveal.
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      weeklyRevenue(30, "2025-12-29"),
      [
        { day: toBusinessDay("2026-03-02"), amount: 40_000 },
        { day: toBusinessDay("2026-04-06"), amount: 38_000 },
      ],
      toBusinessDay("2026-07-27"),
    );
    expect(result.operatingCosts).toBe(78_000);
    expect(result.operatingResult).toBe(672_000);
    // 590,000 + 78,000 of costs = 668,000, so 27 weekly payments.
    expect(result.recoveredOn).toBe("2026-06-29");
  });

  it("settles costs before revenue on the same day", () => {
    // Break-even is never announced a day too early, and the result does not
    // depend on the order rows happened to be entered in.
    const result = computeMotorcycleProfitability(
      { ...FIRST_BIKE, purchasePrice: 10_000 },
      [{ day: toBusinessDay("2026-01-05"), amount: 10_000 }],
      [{ day: toBusinessDay("2026-01-05"), amount: 1000 }],
      toBusinessDay("2026-03-01"),
    );
    expect(result.recoveredOn).toBeNull();
    expect(result.operatingResult).toBe(9000);
  });

  it("projects nothing before a full week has elapsed", () => {
    const result = computeMotorcycleProfitability(FIRST_BIKE, [], [], toBusinessDay("2025-12-31"));
    expect(result.weeklyPace).toBeNull();
    expect(result.estimatedWeeksLeft).toBeNull();
  });

  it("projects no date when the pace is negative", () => {
    const result = computeMotorcycleProfitability(
      FIRST_BIKE,
      weeklyRevenue(4, "2025-12-29", 5000),
      [{ day: toBusinessDay("2026-01-05"), amount: 200_000 }],
      toBusinessDay("2026-01-26"),
    );
    expect(result.operatingResult).toBeLessThan(0);
    expect(result.estimatedWeeksLeft).toBeNull();
  });
});

describe("a motorcycle that was sold", () => {
  const SOLD: MotorcycleForProfitability = {
    ...FIRST_BIKE,
    leftServiceOn: toBusinessDay("2026-06-30"),
  };

  it("counts the sale price towards the launch, never towards the operating result", () => {
    const revenue = weeklyRevenue(20, "2026-01-05", 20_000);
    const result = computeMotorcycleProfitability(SOLD, revenue, [], toBusinessDay("2026-09-01"), {
      day: toBusinessDay("2026-07-02"),
      amount: 300_000,
    });
    expect(result.operatingResult).toBe(400_000);
    expect(result.saleProceeds).toBe(300_000);
    expect(result.netResult).toBe(110_000);
    expect(result.hasRecovered).toBe(true);
    // Recovered on the day the price came in, not before.
    expect(result.recoveredOn).toBe("2026-07-02");
    // The pace is the road's alone: the same with or without the sale.
    expect(result.weeklyPace).toBe(
      computeMotorcycleProfitability(SOLD, revenue, [], toBusinessDay("2026-09-01")).weeklyPace,
    );
    expect(result.estimatedWeeksLeft).toBeNull();
  });

  it("ends on a loss when the price does not cover what is still owed", () => {
    const result = computeMotorcycleProfitability(
      SOLD,
      weeklyRevenue(4, "2026-01-05", 20_000),
      [],
      toBusinessDay("2026-09-01"),
      { day: toBusinessDay("2026-07-02"), amount: 100_000 },
    );
    expect(result.netResult).toBe(80_000 + 100_000 - 590_000);
    expect(result.hasRecovered).toBe(false);
    expect(result.remainingToRecover).toBe(410_000);
  });
});

describe("capital summary", () => {
  it("measures what operations generate, independently of contributions", () => {
    const summary = computeCapitalSummary({
      contributedCapital: 2_537_513,
      distributedCapital: 0,
      fleetValue: 2_700_000,
      cumulativeRevenue: 3_100_000,
      cumulativeExpenses: 2_900_000,
      cashOnHand: 15_000,
      outstandingDebts: 100_000,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    });
    expect(summary.operatingResult).toBe(200_000);
    // Net worth is cash plus fleet less supplier debts, against capital put in.
    expect(summary.returnRate).toBeCloseTo(103.5, 0);
  });

  it("takes the advances written off out of the operating result, and nothing else", () => {
    const base = {
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 600_000,
      cumulativeRevenue: 500_000,
      cumulativeExpenses: 200_000,
      cashOnHand: 400_000,
      outstandingDebts: 0,
      outstandingAdvances: 0,
    };
    const kept = computeCapitalSummary({ ...base, writtenOffAdvances: 0 });
    const lost = computeCapitalSummary({ ...base, writtenOffAdvances: 30_000 });
    expect(kept.operatingResult).toBe(300_000);
    expect(lost.operatingResult).toBe(270_000);
    // No cash moved at the write-off: what the partners hold is the same.
    expect(lost.netWorth).toBe(kept.netWorth);
    expect(operatingResult(500_000, 200_000, 30_000)).toBe(270_000);
  });

  it("counts shortfalls brought back in the result, and not as a second asset", () => {
    const base = {
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 600_000,
      cumulativeRevenue: 500_000,
      cumulativeExpenses: 200_000,
      cashOnHand: 400_000,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    };
    const plain = computeCapitalSummary(base);
    const brought = computeCapitalSummary({ ...base, collectedArrears: 20_000 });
    expect(brought.operatingResult).toBe(plain.operatingResult + 20_000);
    expect(brought.netWorth).toBe(plain.netWorth);
    expect(brought.collectedArrears).toBe(20_000);
  });

  it("counts an outstanding advance as a receivable, not a liability", () => {
    // Cash already left the box (80k). Treating the advance as a debt would
    // shrink net worth twice; counting it as a receivable keeps the handover
    // net-worth-neutral until the driver pays back or defaults.
    const withoutAdvance = computeCapitalSummary({
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 800_000,
      cumulativeRevenue: 0,
      cumulativeExpenses: 0,
      cashOnHand: 120_000,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    });
    const withAdvance = computeCapitalSummary({
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 800_000,
      cumulativeRevenue: 0,
      cumulativeExpenses: 0,
      cashOnHand: 40_000,
      outstandingDebts: 0,
      outstandingAdvances: 80_000,
      writtenOffAdvances: 0,
    });
    expect(withAdvance.returnRate).toBe(withoutAdvance.returnRate);
  });

  it("counts what was paid out to the partners as returned, not lost", () => {
    const beforePayout = computeCapitalSummary({
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 800_000,
      cumulativeRevenue: 500_000,
      cumulativeExpenses: 100_000,
      cashOnHand: 600_000,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    });
    const afterPayout = computeCapitalSummary({
      ...beforePayout,
      cashOnHand: 400_000,
      distributedCapital: 200_000,
    });
    expect(afterPayout.returnRate).toBe(beforePayout.returnRate);
    expect(afterPayout.operatingResult).toBe(beforePayout.operatingResult);
  });

  it("returns null when no capital has been contributed yet", () => {
    const summary = computeCapitalSummary({
      contributedCapital: 0,
      distributedCapital: 0,
      fleetValue: 0,
      cumulativeRevenue: 0,
      cumulativeExpenses: 0,
      cashOnHand: 0,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    });
    expect(summary.returnRate).toBeNull();
    expect(summary.gainRate).toBeNull();
  });

  it("reads a return of 112 for every 100 put in as a gain of 12 %, and a loss as negative", () => {
    const base = {
      contributedCapital: 1_000_000,
      distributedCapital: 100_000,
      fleetValue: 800_000,
      cumulativeRevenue: 0,
      cumulativeExpenses: 0,
      cashOnHand: 220_000,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    };
    const gain = computeCapitalSummary(base);
    expect(gain.netWorth).toBe(1_020_000);
    expect(gain.returnRate).toBe(112);
    expect(gain.gainRate).toBe(12);

    const loss = computeCapitalSummary({ ...base, cashOnHand: 0, outstandingDebts: 20_000 });
    expect(loss.netWorth).toBe(780_000);
    expect(loss.returnRate).toBe(88);
    expect(loss.gainRate).toBe(-12);
  });
});

describe("a partner's position", () => {
  it("shares today's net worth in proportion to what each put in", () => {
    expect(
      partnerPosition({
        contributed: 750_000,
        totalContributed: 1_000_000,
        paidOut: 50_000,
        netWorth: 1_200_000,
      }),
    ).toEqual({ contributed: 750_000, share: 75, paidOut: 50_000, netWorthShare: 900_000 });
  });

  it("rounds a share of the net worth to whole minor units", () => {
    const position = partnerPosition({
      contributed: 1,
      totalContributed: 3,
      paidOut: 0,
      netWorth: 1_000,
    });
    expect(position.netWorthShare).toBe(333);
    expect(Number.isInteger(position.netWorthShare)).toBe(true);
    expect(position.share).toBeCloseTo(100 / 3, 10);
  });

  it("holds nothing of a fleet nobody has put capital into yet", () => {
    expect(
      partnerPosition({ contributed: 0, totalContributed: 0, paidOut: 0, netWorth: 50_000 }),
    ).toEqual({ contributed: 0, share: null, paidOut: 0, netWorthShare: 0 });
  });
});

describe("a motorcycle that has left the fleet", () => {
  it("measures its pace over the weeks it was on the road and projects nothing", () => {
    // Twenty weeks at 25,000, last on the road on 17 May, reported on in September.
    const sold = { ...FIRST_BIKE, leftServiceOn: toBusinessDay("2026-05-17") };
    const result = computeMotorcycleProfitability(
      sold,
      weeklyRevenue(20, "2025-12-29"),
      [],
      toBusinessDay("2026-09-14"),
    );
    expect(result.hasLeftService).toBe(true);
    expect(result.weeklyPace).toBe(25_000);
    expect(result.estimatedWeeksLeft).toBeNull();
    expect(result.remainingToRecover).toBe(90_000);
  });

  it("still projects before the day it leaves", () => {
    const leaving = { ...FIRST_BIKE, leftServiceOn: toBusinessDay("2026-12-31") };
    const result = computeMotorcycleProfitability(
      leaving,
      weeklyRevenue(20, "2025-12-29"),
      [],
      toBusinessDay("2026-05-17"),
    );
    expect(result.hasLeftService).toBe(false);
    expect(result.estimatedWeeksLeft).toBe(4);
  });
});

describe("the fleet's recovery", () => {
  const bike = (id: string, purchasePrice: number) => ({ ...FIRST_BIKE, id, purchasePrice });
  const asOf = toBusinessDay("2026-09-07");

  it("sums what each launch earned back, never less than nothing, and counts the paid-off", () => {
    const paidOff = computeMotorcycleProfitability(
      bike("paid-off", 100_000),
      weeklyRevenue(10, "2026-01-05", 20_000),
      [],
      asOf,
    );
    const losing = computeMotorcycleProfitability(
      bike("losing", 300_000),
      [],
      [{ day: toBusinessDay("2026-02-02"), amount: 50_000 }],
      asOf,
    );

    const fleet = fleetRecovery([paidOff, losing]);

    expect(fleet).toEqual({
      investment: 400_000,
      recovered: 100_000,
      rate: 25,
      recoveredCount: 1,
    });
  });

  it("has no rate before anything was invested", () => {
    expect(fleetRecovery([])).toEqual({
      investment: 0,
      recovered: 0,
      rate: null,
      recoveredCount: 0,
    });
  });
});

describe("which way the return went", () => {
  it("is a gain above the capital put in, a loss below it, nothing when even or unknown", () => {
    expect(returnDirection(12)).toBe("GAIN");
    expect(returnDirection(-8)).toBe("LOSS");
    expect(returnDirection(0)).toBe("NONE");
    expect(returnDirection(null)).toBe("NONE");
  });

  // 400 more than a million put in is 0.04 %: "0 %" on a screen that prints one
  // decimal, and still a gain. The direction is read off the rate as computed,
  // not off the figure the screen rounds it to.
  it("reads a gain too small to print as the gain it is", () => {
    const summary = computeCapitalSummary({
      contributedCapital: 1_000_000,
      distributedCapital: 0,
      fleetValue: 0,
      cumulativeRevenue: 0,
      cumulativeExpenses: 0,
      cashOnHand: 1_000_400,
      outstandingDebts: 0,
      outstandingAdvances: 0,
      writtenOffAdvances: 0,
    });
    expect(returnDirection(summary.gainRate)).toBe("GAIN");
  });
});
