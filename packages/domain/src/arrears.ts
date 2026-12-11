/**
 * A short day can leave what the driver still owes.
 *
 * The takings are what was handed over. The gap under the target is not cash
 * that left the drawer, so it is not an advance: an advance would shrink the
 * box the count is compared with, and the next count would invent a surplus.
 * It is a receivable that posts nothing. Paying it later brings the cash in,
 * and that cash is takings that arrived late.
 */

import { RevenueType, type ShortfallReason } from "./enums";
import { isPlannedStandDown, needsShortfallReason } from "./revenue";

/**
 * What the driver still owes for a short day, or nothing.
 *
 * The gap is the target less what was handed over. A day the week does not
 * make due, an agreed half day, a full day and a planned stand-down owe
 * nothing: the fleet was not asking for the target, or it was handed over.
 */
export function arrearsGap(input: {
  readonly target: number;
  /** What the driver handed over, a retention included. */
  readonly handedOver: number;
  readonly type: RevenueType;
  readonly reason?: ShortfallReason | null;
  /** False on the driver's day and on a rest day. */
  readonly owesTarget: boolean;
}): number {
  if (!input.owesTarget) return 0;
  if (input.type === RevenueType.HALF_DAY || input.type === RevenueType.FULL_DAY) return 0;
  if (isPlannedStandDown(input.reason)) return 0;
  if (!needsShortfallReason(input.handedOver, input.target)) return 0;
  return input.target - input.handedOver;
}
