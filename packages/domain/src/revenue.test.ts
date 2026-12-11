import { describe, expect, it } from "vitest";
import { refusal } from "./test/refusal";
import { RevenueType, ShortfallReason } from "./enums";
import {
  isPlannedStandDown,
  needsAmountConfirmation,
  needsShortfallReason,
  prepareRevenue,
  revenueBreaches,
  splitRevenue,
  suggestRevenueType,
} from "./revenue";

const TERMS = { dailyTarget: 6000, maintenanceShare: 1000 };

describe("splitRevenue", () => {
  it("feeds the maintenance fund only on a full day", () => {
    expect(splitRevenue({ amount: 6000, type: RevenueType.FULL_DAY }, TERMS)).toEqual({
      cashShare: 5000,
      maintenanceShare: 1000,
    });
  });

  it("sends a half day entirely to cash", () => {
    expect(splitRevenue({ amount: 3000, type: RevenueType.HALF_DAY }, TERMS)).toEqual({
      cashShare: 3000,
      maintenanceShare: 0,
    });
  });

  it("caps the fund at what was actually collected", () => {
    expect(splitRevenue({ amount: 800, type: RevenueType.FULL_DAY }, TERMS)).toEqual({
      cashShare: 0,
      maintenanceShare: 800,
    });
  });

  it("produces no movement on a zero day", () => {
    expect(splitRevenue({ amount: 0, type: RevenueType.NONE }, TERMS)).toEqual({
      cashShare: 0,
      maintenanceShare: 0,
    });
  });
});

describe("suggestRevenueType", () => {
  it("maps amount to the conventional type, leaving the last word to the manager", () => {
    expect(suggestRevenueType(0, TERMS.dailyTarget)).toBe(RevenueType.NONE);
    expect(suggestRevenueType(3000, TERMS.dailyTarget)).toBe(RevenueType.HALF_DAY);
    expect(suggestRevenueType(6000, TERMS.dailyTarget)).toBe(RevenueType.FULL_DAY);
    expect(suggestRevenueType(4500, TERMS.dailyTarget)).toBe(RevenueType.PARTIAL);
    expect(suggestRevenueType(7000, TERMS.dailyTarget)).toBe(RevenueType.FULL_DAY);
  });
});

describe("the rules a day's takings are held to", () => {
  it("requires a reason on a day with no takings", () => {
    expect(() => prepareRevenue({ amount: 0, type: RevenueType.NONE }, TERMS)).toThrow(
      refusal("validation.noneNeedsReason"),
    );
    expect(() =>
      prepareRevenue({ amount: 0, type: RevenueType.NONE, reason: ShortfallReason.RAIN }, TERMS),
    ).not.toThrow();
  });

  it("rejects a NONE row that still carries money", () => {
    expect(() =>
      prepareRevenue({ amount: 1000, type: RevenueType.NONE, reason: ShortfallReason.RAIN }, TERMS),
    ).toThrow(refusal("validation.noneNeedsZero"));
  });

  it("requires a shortfall reason below the daily target", () => {
    const refused = () => prepareRevenue({ amount: 4000, type: RevenueType.PARTIAL }, TERMS);
    expect(refused).toThrow(refusal("validation.shortfallNeedsReason"));
    expect(refused).toThrow(expect.objectContaining({ params: { target: TERMS.dailyTarget } }));
  });

  it("requires a note when the reason is 'other', whether or not money came in", () => {
    const other = { reason: ShortfallReason.OTHER };
    expect(() =>
      prepareRevenue({ amount: 0, type: RevenueType.NONE, ...other, note: "  " }, TERMS),
    ).toThrow(expect.objectContaining({ messageKey: "validation.otherNeedsNote" }));
    expect(() =>
      prepareRevenue({ amount: 4000, type: RevenueType.PARTIAL, ...other }, TERMS),
    ).toThrow(expect.objectContaining({ messageKey: "validation.otherNeedsNote" }));
    expect(() =>
      prepareRevenue(
        { amount: 4000, type: RevenueType.PARTIAL, ...other, note: "Police checkpoint" },
        TERMS,
      ),
    ).not.toThrow();
  });

  it("does not ask a named reason for a note", () => {
    expect(() =>
      prepareRevenue({ amount: 0, type: RevenueType.NONE, reason: ShortfallReason.RAIN }, TERMS),
    ).not.toThrow();
  });

  it("freezes the split at prepare time", () => {
    const prepared = prepareRevenue({ amount: 6000, type: RevenueType.FULL_DAY }, TERMS);
    expect(prepared.cashShare + prepared.maintenanceShare).toBe(prepared.amount);
  });
});

describe("planned stand-down", () => {
  it("treats maintenance, holidays and granted days as decisions, not failures", () => {
    expect(isPlannedStandDown(ShortfallReason.MAINTENANCE)).toBe(true);
    expect(isPlannedStandDown(ShortfallReason.PUBLIC_HOLIDAY)).toBe(true);
    expect(isPlannedStandDown(ShortfallReason.GRANTED_DAY)).toBe(true);
    expect(isPlannedStandDown(ShortfallReason.RAIN)).toBe(false);
    expect(isPlannedStandDown(null)).toBe(false);
  });
});

describe("the type a day is stored with", () => {
  /** The type an entry is settled on, a reason given so no shortfall rule refuses it. */
  const settled = (amount: number, type: RevenueType) =>
    prepareRevenue({ amount, type, reason: ShortfallReason.RAIN }, TERMS).type;

  it("makes any amount at or above the target a full day", () => {
    expect(settled(6000, RevenueType.PARTIAL)).toBe(RevenueType.FULL_DAY);
    expect(settled(9000, RevenueType.HALF_DAY)).toBe(RevenueType.FULL_DAY);
  });

  it("refuses to call a short day full, and keeps the manager's half day", () => {
    expect(settled(3000, RevenueType.FULL_DAY)).toBe(RevenueType.HALF_DAY);
    expect(settled(4000, RevenueType.FULL_DAY)).toBe(RevenueType.PARTIAL);
    expect(settled(2500, RevenueType.HALF_DAY)).toBe(RevenueType.HALF_DAY);
  });

  it("leaves a day without takings alone", () => {
    expect(settled(0, RevenueType.NONE)).toBe(RevenueType.NONE);
  });

  it("feeds the fund only once the type is settled", () => {
    const prepared = prepareRevenue(
      { amount: 6000, type: RevenueType.PARTIAL, reason: null },
      TERMS,
    );
    expect(prepared).toMatchObject({
      type: RevenueType.FULL_DAY,
      maintenanceShare: 1000,
      target: 6000,
    });
  });
});

describe("needsShortfallReason", () => {
  it("asks for a reason below the target, and not at it", () => {
    expect(needsShortfallReason(5999, 6000)).toBe(true);
    expect(needsShortfallReason(6000, 6000)).toBe(false);
    expect(needsShortfallReason(7000, 6000)).toBe(false);
  });

  // The screen asks for the reason on one side of this line and
  // the writer (`prepareRevenue`) refuses the entry without one on the other, so the two
  // are held against each other here: a day the form accepts and the server
  // refuses is a day stuck in the device's queue.
  it("draws the line exactly where the writer does", () => {
    const short = { amount: TERMS.dailyTarget - 1, type: RevenueType.PARTIAL };
    const full = { amount: TERMS.dailyTarget, type: RevenueType.PARTIAL };

    expect(needsShortfallReason(short.amount, TERMS.dailyTarget)).toBe(true);
    expect(() => prepareRevenue(short, TERMS)).toThrow(
      expect.objectContaining({ messageKey: "validation.shortfallNeedsReason" }),
    );

    expect(needsShortfallReason(full.amount, TERMS.dailyTarget)).toBe(false);
    expect(() => prepareRevenue(full, TERMS)).not.toThrow();
  });
});

describe("needsAmountConfirmation", () => {
  it("asks for a second look from twice the target, where a slipped zero lands", () => {
    expect(needsAmountConfirmation(11_999, 6000, 200)).toBe(false);
    expect(needsAmountConfirmation(12_000, 6000, 200)).toBe(true);
    expect(needsAmountConfirmation(60_000, 6000, 200)).toBe(true);
  });

  it("asks from the share of the target the manager set", () => {
    expect(needsAmountConfirmation(8_999, 6000, 150)).toBe(false);
    expect(needsAmountConfirmation(9_000, 6000, 150)).toBe(true);
  });

  it("never asks when there is no target to compare with", () => {
    expect(needsAmountConfirmation(5000, 0, 200)).toBe(false);
  });
});

describe("an agreed half day", () => {
  it("asks why a day fell short, but not of an agreed half day at exactly half the target", () => {
    expect(needsShortfallReason(2999, 6000)).toBe(true);
    expect(needsShortfallReason(3000, 6000)).toBe(false);
    expect(needsShortfallReason(3001, 6000)).toBe(true);
    expect(needsShortfallReason(6000, 6000)).toBe(false);
    // An odd target has no exact half: every day short of it says why.
    expect(needsShortfallReason(3000, 6001)).toBe(true);
  });

  it("lets the writer take an agreed half day with no reason", () => {
    expect(revenueBreaches({ amount: 3000, type: RevenueType.HALF_DAY }, 6000)).toEqual([]);
    expect(prepareRevenue({ amount: 3000, type: RevenueType.HALF_DAY }, TERMS)).toMatchObject({
      type: RevenueType.HALF_DAY,
      cashShare: 3000,
      maintenanceShare: 0,
    });
  });
});

describe("revenueBreaches", () => {
  it("names every rule an entry breaks, each on its field", () => {
    expect(
      revenueBreaches({ amount: 1000, type: RevenueType.NONE, reason: ShortfallReason.OTHER }).map(
        (breach) => [breach.field, breach.messageKey],
      ),
    ).toEqual([
      ["amount", "validation.noneNeedsZero"],
      ["note", "validation.otherNeedsNote"],
    ]);
  });

  it("leaves the shortfall to whoever knows the target", () => {
    const short = { amount: 4000, type: RevenueType.PARTIAL };
    expect(revenueBreaches(short)).toEqual([]);
    expect(revenueBreaches(short, TERMS.dailyTarget)).toEqual([
      expect.objectContaining({
        field: "reason",
        messageKey: "validation.shortfallNeedsReason",
        params: { target: TERMS.dailyTarget },
      }),
    ]);
    expect(
      revenueBreaches({ amount: 6000, type: RevenueType.FULL_DAY }, TERMS.dailyTarget),
    ).toEqual([]);
  });
});
