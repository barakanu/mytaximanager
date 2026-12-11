import type { DriverStatus, MotorcycleStatus } from "@mtm/domain";
import type { BadgeTone } from "@/lib/quality";

/**
 * What a status claims in its badge, one table per vocabulary, so the list, a
 * record's page and the day's slip give one status one colour.
 *
 * Keyed by the enum itself: a status added to the domain without a tone here
 * fails the type check rather than falling back to grey.
 */

export const MOTORCYCLE_STATUS_TONE = {
  ACTIVE: "positive",
  SOLD: "neutral",
} as const satisfies Record<MotorcycleStatus, BadgeTone>;

export const DRIVER_STATUS_TONE = {
  ACTIVE: "positive",
  LEFT: "neutral",
} as const satisfies Record<DriverStatus, BadgeTone>;

/**
 * A state derived from a dated period rather than stored: a motorcycle at the
 * garage, a driver suspended. It warns, beside the status it does not replace.
 */
export const PERIOD_TONE = "warning" as const satisfies BadgeTone;
