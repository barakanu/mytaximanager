import { LEGACY_FLEET_ID } from "@mtm/database";
import { OPERATION } from "@mtm/domain";

/**
 * The one week a test database is seeded with — `OPERATION`'s working days
 * DUE, the others the driver's, from long ago — as the owner writes it back.
 *
 * The week table is kept across resets, refuses a DELETE even to its owner,
 * and is emptied here as the fixtures empty everything else: TRUNCATE under
 * the fixture setting. Shared by the suite's start (`global-setup.ts`) and by
 * `restoreSeedWeek`, for a file that set weeks of its own.
 */
export function seedWeekStatement(): string {
  const kind = (weekday: number) =>
    OPERATION.workingDays.includes(weekday as never) ? "'DUE'" : "'DRIVER'";
  return `
    BEGIN;
    SELECT set_config('mtm.allow_fixture_truncate', 'on', true);
    TRUNCATE TABLE "working_weeks";
    INSERT INTO "working_weeks"
      ("id", "fleetId", "startsOn", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    VALUES (gen_random_uuid(), '${LEGACY_FLEET_ID}', DATE '2000-01-01',
      ${kind(1)}, ${kind(2)}, ${kind(3)}, ${kind(4)}, ${kind(5)}, ${kind(6)}, ${kind(0)});
    COMMIT;
  `;
}

/**
 * The activity's first day a test database records from: the seeded week's,
 * before every day a fixture writes. The operations row is kept across resets
 * and the migrate step starts a new database on the day it is created, so the
 * suite's start sets it (`global-setup.ts`) and `restoreSeededTerms` puts it
 * back after a file that moved it.
 */
export const TEST_ACTIVITY_START = "2000-01-01";

/** The statement that moves the activity's start back to {@link TEST_ACTIVITY_START}, as the owner. */
export function seedActivityStartStatement(): string {
  return `UPDATE "operations" SET "activityStartsOn" = DATE '${TEST_ACTIVITY_START}' WHERE "fleetId" = '${LEGACY_FLEET_ID}'`;
}
