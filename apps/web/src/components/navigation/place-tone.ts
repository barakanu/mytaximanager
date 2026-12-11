import type { Place } from "@/components/navigation/destinations";

/**
 * The hue a place is told by.
 *
 * The icon wears the ink; the rail's current screen sits on the wash. The
 * label stays the text's ink, and the filled accent stays the primary
 * action's. Settings and the console are not places and wear neither.
 */
const TONE = {
  dailySection: { ink: "text-place-day", wash: "bg-place-day-soft" },
  moneySection: { ink: "text-place-money", wash: "bg-place-money-soft" },
  fleetSection: { ink: "text-place-fleet", wash: "bg-place-fleet-soft" },
  reportsSection: { ink: "text-place-reports", wash: "bg-place-reports-soft" },
} as const;

export function placeTone(titleKey: Place["titleKey"]): { ink: string; wash: string } {
  const tone = TONE[titleKey as keyof typeof TONE];
  if (!tone) throw new Error(`No hue for ${titleKey}`);
  return tone;
}
