import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RevenueType, ShortfallReason, membersOf } from "./enums";
import { prepareRevenue, splitRevenue, suggestRevenueType } from "./revenue";
import { amount } from "./test/arbitraries";

/** A day's takings, split and settled, over every amount and every pair of terms. */

const terms = fc.integer({ min: 1, max: 1_000_000 }).chain((dailyTarget) =>
  fc.record({
    dailyTarget: fc.constant(dailyTarget),
    maintenanceShare: fc.integer({ min: 0, max: dailyTarget - 1 }),
  }),
);
const type = fc.constantFrom(...membersOf(RevenueType));

describe("the split of a day's takings", () => {
  it("is two whole, non-negative shares that add up to the amount", () => {
    fc.assert(
      fc.property(amount, type, terms, (value, kind, motorcycle) => {
        const split = splitRevenue({ amount: value, type: kind }, motorcycle);
        expect(Number.isInteger(split.cashShare)).toBe(true);
        expect(Number.isInteger(split.maintenanceShare)).toBe(true);
        expect(split.cashShare).toBeGreaterThanOrEqual(0);
        expect(split.maintenanceShare).toBeGreaterThanOrEqual(0);
        expect(split.cashShare + split.maintenanceShare).toBe(value);
      }),
    );
  });

  it("feeds the maintenance fund on a full day only, and never beyond its share", () => {
    fc.assert(
      fc.property(amount, type, terms, (value, kind, motorcycle) => {
        const split = splitRevenue({ amount: value, type: kind }, motorcycle);
        if (kind !== RevenueType.FULL_DAY) expect(split.maintenanceShare).toBe(0);
        expect(split.maintenanceShare).toBeLessThanOrEqual(motorcycle.maintenanceShare);
      }),
    );
  });
});

describe("a day's takings, settled", () => {
  it("is a full day exactly when it reaches the target, and splits as one", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2_000_000 }),
        type,
        terms,
        (value, kind, motorcycle) => {
          fc.pre(kind !== RevenueType.NONE);
          const prepared = prepareRevenue(
            { amount: value, type: kind, reason: ShortfallReason.RAIN },
            motorcycle,
          );
          expect(prepared.type === RevenueType.FULL_DAY).toBe(value >= motorcycle.dailyTarget);
          expect(prepared.cashShare + prepared.maintenanceShare).toBe(value);
          expect(prepared.target).toBe(motorcycle.dailyTarget);
        },
      ),
    );
  });

  it("suggests the type the writer would settle on", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2_000_000 }), terms, (value, motorcycle) => {
        const suggested = suggestRevenueType(value, motorcycle.dailyTarget);
        const settled = prepareRevenue(
          { amount: value, type: suggested, reason: ShortfallReason.RAIN },
          motorcycle,
        ).type;
        expect(settled).toBe(suggested);
      }),
    );
  });
});
