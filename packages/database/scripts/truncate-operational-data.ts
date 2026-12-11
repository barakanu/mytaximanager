import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";
import { truncateOperationalTables } from "../src/owner/truncate";
// The repository's single source of truth for "which database may be emptied",
// shared with the end-to-end fixtures and tested by `pnpm test:tooling`.
import { isFixtureDisposable, redact } from "../../../scripts/test-database-url";

await loadCheckoutEnv();

/**
 * Empties the operational tables, leaving the accounts in place.
 *
 * For the end-to-end suite and for wiping a demonstration database.
 */

const WITH_ACCOUNTS = process.env.RESET_ACCOUNTS === "1";
/** The weeks too, for a fixture whose seed writes a first week of its own (`SEED_WORKING_DAYS`). */
const WITH_WEEKS = process.env.RESET_WORKING_WEEK === "1";
/** The activity's first day, for a fixture that records days before the one it runs on. */
const ACTIVITY_STARTS_ON = process.env.RESET_ACTIVITY_STARTS_ON || undefined;

// Truncation is an owner's privilege: the application role has no TRUNCATE.
const connectionString = process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_ADMIN_URL is not set");

if (process.env.NODE_ENV === "production" && process.env.ALLOW_DESTRUCTIVE !== "yes") {
  throw new Error("Refusing to truncate a production database. Set ALLOW_DESTRUCTIVE=yes.");
}

// The name is the permission, and it is checked here rather than only in the
// callers. `NODE_ENV === "production"` was the whole guard until now, and
// nothing that runs this ever sets it — not the end-to-end fixtures, not a
// developer typing the command. That is how a development database was emptied
// on 2026-09-20, silently, on a green run. A name carrying `test`
// or `e2e` as one of its words was made to be emptied; every other name is
// somebody's data, and emptying one is a deliberate act, not a default.
if (!isFixtureDisposable(connectionString) && process.env.ALLOW_DESTRUCTIVE !== "yes") {
  throw new Error(
    `Refusing to empty ${redact(connectionString)}: its name does not mark it\n` +
      "  disposable, and this script truncates every operational table it finds.\n" +
      "  Create the disposable database and point this at it:\n\n" +
      "      pnpm db:test:setup\n\n" +
      "  Or, to empty this one on purpose — a demonstration database before\n" +
      "  `pnpm db:demo` replays into it — say so:\n\n" +
      "      ALLOW_DESTRUCTIVE=yes pnpm --filter @mtm/database run truncate\n",
  );
}

try {
  await truncateOperationalTables({
    connectionString,
    includeUsers: WITH_ACCOUNTS,
    includeWorkingWeeks: WITH_WEEKS,
    ...(ACTIVITY_STARTS_ON ? { activityStartsOn: ACTIVITY_STARTS_ON } : {}),
  });
} finally {
  // The owner pool is kept open for the length of a process; a one-shot script
  // has to say when that is over or it never exits.
  await closeOwnerPools();
}

console.info(`Truncated operational tables${WITH_ACCOUNTS ? " (including accounts)" : ""}.`);
