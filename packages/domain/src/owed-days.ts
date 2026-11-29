/**
 * When a day's takings stop being awaited and start being missing.
 *
 * The takings are handed over during the day, and the evening reminder is
 * when the managers are told what was not recorded. Until then the day is
 * under way: a motorcycle with nothing entered at noon is not missing, and a
 * catch-up list that said so from the morning contradicted the reminder that
 * waited until the evening. So the day turns missing at the reminder's hour,
 * everywhere, from this one place — the hour a manager set in Settings, as in
 * force that day (`reminderTimesOn`), which is the hour the worker sends it.
 */

import { addDays } from "./calendar/arithmetic";
import { type BusinessDay, businessDayOf, zonedInstant } from "./calendar/business-day";
import { type FleetSettings, reminderTimesOn } from "./fleet-settings";
import type { OperatingTerms } from "./operating-terms";

/**
 * The last day whose takings are owed at `now`: today once the evening
 * reminder's hour in force today has come, yesterday before it.
 */
export function lastOwedDay(
  terms: Pick<OperatingTerms, "timeZone">,
  settings: FleetSettings,
  now: Date,
): BusinessDay {
  const today = businessDayOf(now, terms.timeZone);
  const evening = reminderTimesOn(settings, today).missingRevenue;
  const rings = zonedInstant(today, Math.floor(evening / 60), evening % 60, terms.timeZone);
  return now.getTime() >= rings.getTime() ? today : addDays(today, -1);
}
