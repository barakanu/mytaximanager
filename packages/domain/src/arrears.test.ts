import { describe, expect, it } from "vitest";
import { arrearsGap } from "./arrears";
import { RevenueType, ShortfallReason } from "./enums";

const TARGET = 6_000;

describe("arrearsGap", () => {
  it("is the target less what was handed over on a short day", () => {
    expect(
      arrearsGap({
        target: TARGET,
        handedOver: 4_000,
        type: RevenueType.PARTIAL,
        reason: ShortfallReason.RAIN,
        owesTarget: true,
      }),
    ).toBe(2_000);
  });

  it("is the whole target when nothing was handed over", () => {
    expect(
      arrearsGap({
        target: TARGET,
        handedOver: 0,
        type: RevenueType.NONE,
        reason: ShortfallReason.RAIN,
        owesTarget: true,
      }),
    ).toBe(TARGET);
  });

  it("is nothing when the day was not owed, was agreed, or was handed over", () => {
    const owed = {
      target: TARGET,
      handedOver: 0,
      type: RevenueType.NONE,
      reason: ShortfallReason.RAIN,
      owesTarget: true,
    };
    expect(arrearsGap({ ...owed, owesTarget: false })).toBe(0);
    expect(arrearsGap({ ...owed, type: RevenueType.HALF_DAY, handedOver: TARGET / 2 })).toBe(0);
    expect(arrearsGap({ ...owed, type: RevenueType.FULL_DAY, handedOver: TARGET })).toBe(0);
    expect(arrearsGap({ ...owed, reason: ShortfallReason.GRANTED_DAY })).toBe(0);
    expect(arrearsGap({ ...owed, reason: ShortfallReason.PUBLIC_HOLIDAY })).toBe(0);
    expect(arrearsGap({ ...owed, reason: ShortfallReason.MAINTENANCE })).toBe(0);
    expect(arrearsGap({ ...owed, handedOver: TARGET, type: RevenueType.FULL_DAY })).toBe(0);
  });
});
