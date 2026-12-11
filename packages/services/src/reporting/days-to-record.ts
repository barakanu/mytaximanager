import {
  type BusinessDay,
  type DayCoverage,
  addDays,
  coverageByDay,
  lastOwedDay,
} from "@mtm/domain";
import { revenuesForPerformance } from "../documents/revenues";
import { fleetCalendar } from "../fleet/calendar";
import { motorcyclesForFigures } from "../fleet/motorcycles";
import { fleetSettings } from "../shared/fleet-settings";
import { activityStart, operatingTerms } from "../shared/terms";

/**
 * The days still to record: the one answer to "which days am I behind on".
 *
 * A day is to record when some motorcycle owed its takings on it — the one
 * rule says so (`expectationOf`: in service, not stood down, a due day of the
 * week in force, a driver on duty) — and nothing is entered for it. Asked
 * over a window, it is answered from the later of the window's first day and
 * the activity's, to the earlier of the window's last day and the last day
 * owed (`lastOwedDay`: today only once the evening reminder has rung).
 *
 * Today's catch-up list, the dashboard, the week, the month's statement,
 * performance and the closing's preview each used to count or list these
 * days their own way — up to today or up to yesterday, from the first ledger
 * line or from 2000 — and a screen could say three days were missing while
 * the next said five. They all read this.
 */
export async function daysToRecord(
  from: BusinessDay,
  to: BusinessDay,
  now: Date = new Date(),
): Promise<DayCoverage[]> {
  const [terms, settings, start] = await Promise.all([
    operatingTerms(),
    fleetSettings(),
    activityStart(),
  ]);
  const owedThrough = lastOwedDay(terms, settings, now);
  const first = from < start ? start : from;
  const last = to > owedThrough ? owedThrough : to;
  if (first > last) return [];
  const [motorcycles, revenues, calendar] = await Promise.all([
    motorcyclesForFigures(),
    revenuesForPerformance(first, last),
    fleetCalendar(first, last),
  ]);
  return coverageByDay(motorcycles, revenues, first, last, calendar).filter(
    (entry) => entry.missing > 0,
  );
}

/**
 * The days to record within the catch-up window Settings gives
 * (`catchUpDays`), up to `today`: what the day's screen lists.
 */
export async function catchUpDays(
  today: BusinessDay,
  now: Date = new Date(),
): Promise<DayCoverage[]> {
  const { catchUpDays: window } = await fleetSettings();
  return daysToRecord(addDays(today, -window), today, now);
}
