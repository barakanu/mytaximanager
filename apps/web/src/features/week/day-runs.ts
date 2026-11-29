import type { WeekDay } from "@mtm/services";

/** Days in a row that say the same thing, the first to the last. */
export type DayRun = readonly [WeekDay, ...WeekDay[]];

/**
 * Whether two neighbouring days are one statement: the motorcycle off the
 * road for the same reason, nobody on duty, or not expected on the road at
 * all. A day that was recorded, or is waiting to be, is always its own cell —
 * it has a figure, a record or an entry screen of its own to open.
 */
function sameStatement(a: WeekDay, b: WeekDay): boolean {
  if (a.state !== b.state) return false;
  if (a.state === "STOOD_DOWN") return a.standDown === b.standDown;
  return a.state === "NO_DRIVER" || a.state === "NOT_IN_SERVICE";
}

/**
 * A motorcycle's week as runs of days, for a phone's card.
 *
 * Five days share 296 pixels there. A motorcycle at the garage all week read
 * "Réparat…" five times, cut each time; as one run it is one box across the
 * five days, with the word in full, said once.
 */
export function dayRuns(days: readonly WeekDay[]): DayRun[] {
  const runs: [WeekDay, ...WeekDay[]][] = [];
  for (const day of days) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (run && last && sameStatement(last, day)) run.push(day);
    else runs.push([day]);
  }
  return runs;
}
