import { vi } from "vitest";
import { prisma } from "@mtm/database";
import { type BusinessDay, OPERATION, toBusinessDay, todayIn } from "@mtm/domain";

/**
 * The one clock of the suite.
 *
 * Every test runs at noon, where the fleet operates, on a day that never
 * moves. A test that read the real day and then called a service that read it
 * again straddled the fleet's midnight once a night (23:00 UTC), and the two
 * disagreed; a fixture derived from the real day aged with the calendar. Now
 * the test, the fixture and every service that reads the clock itself —
 * `currentBusinessDay()`, `correctionMoment()`, a `now = new Date()` default —
 * see the same instant, whatever the machine's clock says.
 *
 * Only `Date` is faked: the database driver's timers must keep running for
 * real. The clock advances with real time from where it is set, so rows
 * written one after another still carry instants in the order they were
 * written; it is set back to `NOW` before every test
 * (`reset-module-state.ts`).
 *
 * What the database reads for itself — `now()` in a trigger, a column's
 * `DEFAULT CURRENT_TIMESTAMP` on a raw insert — stays on the real clock. A
 * test that compares such an instant with one the application wrote puts the
 * suite on the database's clock first (`onDatabaseClock`).
 */

/** The instant every test starts at: noon in the fleet's zone (UTC+1). */
const NOW = new Date("2026-09-27T11:00:00.000Z");

/** The fleet's day at `NOW`: what "today" is in every test. */
export const TODAY: BusinessDay = toBusinessDay("2026-09-27");

if (todayIn(OPERATION, NOW) !== TODAY) {
  throw new Error(`The suite's clock is inconsistent: ${NOW.toISOString()} is not ${TODAY}`);
}

/**
 * Sets the clock to `instant`: advancing from there like a real clock, or
 * `frozen` on it, so that rows written in a row share their instant to the
 * millisecond. Undone by `restoreClock`, and after every test.
 */
export function clockAt(instant: Date | string, { frozen = false } = {}): void {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(instant), shouldAdvanceTime: !frozen });
}

/** Back to the suite's clock, at `NOW`. */
export function restoreClock(): void {
  clockAt(NOW);
}

/**
 * Puts the suite's clock where the database's is, advancing from there: for a
 * test that compares an instant the database stamps itself (`updatedAt` on a
 * raw UPDATE, through its trigger) with one the application wrote. In
 * production the two clocks are one; here the suite's is fixed and the
 * database's is not.
 */
export async function onDatabaseClock(): Promise<void> {
  const [row] = await prisma.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
  clockAt(row!.now);
}
