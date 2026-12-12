import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTool } from "../../../../scripts/lib/resolve-tool";
// The one statement of "which database may be emptied", shared with the
// truncate script and the Playwright configuration, and tested by
// `pnpm test:tooling`.
import { isFixtureDisposable, redact } from "../../../../scripts/test-database-url";

/**
 * The database the suite drives: emptied and seeded again before each spec
 * file, so a file reads only what it builds itself. And each test only what
 * it builds itself, or what the file's `beforeAll` builds: a test that fails
 * is retried in a new worker, whose `beforeAll` runs this reset again, so a
 * test that read what the tests before it had written fails every retry.
 */

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/**
 * The activity's first day in every spec: early enough for any day a spec
 * records, late enough that "since the start" stays a short report.
 */
const E2E_ACTIVITY_START = "2025-01-01";

/**
 * Empties every operational table, accounts included, and seeds the
 * placeholder accounts again.
 *
 * TRUNCATE rather than DELETE, because the ledger refuses deletes by design.
 * What describes the deployment rather than its books — the operating terms,
 * the locales — is kept, so a spec reads a default it may have changed rather
 * than assuming one.
 *
 * The working week is written again, with every day due: the suite records
 * "today" whatever weekday it runs on, and on the driver's day the day's
 * screen rightly asks nothing (`expectationOf`). A spec about the week sets
 * one of its own.
 *
 * The activity starts on {@link E2E_ACTIVITY_START}: the specs record days
 * before the one they run on, and a database created today starts today.
 */
export function resetDatabase(): void {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to run the end-to-end suite");
  }
  if (!process.env.DATABASE_ADMIN_URL) {
    // Truncation is an owner's privilege; the application role has no TRUNCATE.
    throw new Error("DATABASE_ADMIN_URL is required to reset the end-to-end database");
  }

  // The name is the permission, exactly as it is for the integration suite.
  // What follows truncates every operational table with the append-only
  // trigger switched off, accounts included, in whatever the environment
  // names; nothing in this path ever sets NODE_ENV, so the production check
  // inside the truncate script never fired. That is the 2026-09-20 loss, on
  // the one path its fix did not reach.
  for (const role of ["DATABASE_URL", "DATABASE_ADMIN_URL"] as const) {
    if (isFixtureDisposable(process.env[role])) continue;
    throw new Error(
      `Refusing to empty ${redact(process.env[role])}: ${role} names a database whose ` +
        "name does not mark it disposable, and this suite empties every table it " +
        "finds — accounts included.\n" +
        "  Create the disposable database and point the suite at it:\n\n" +
        "      pnpm db:test:setup\n\n" +
        "  That writes TEST_DATABASE_URL and TEST_DATABASE_ADMIN_URL into .env, which " +
        "the Playwright configuration uses when .env's own pair is not disposable. Or " +
        "set DATABASE_URL and DATABASE_ADMIN_URL (or E2E_DATABASE_URL and " +
        "E2E_DATABASE_ADMIN_URL) to a database whose name says so: `<database>_e2e`.",
    );
  }

  // Delegated to the database package rather than inlined here: the workspace
  // resolves its own specifiers, and the same command is useful by hand. One
  // process truncates and seeds; two `pnpm` starts used to dominate the file.
  execFileSync(resolveTool("pnpm"), ["--filter", "@mtm/database", "run", "reset-fixture"], {
    stdio: "inherit",
    env: {
      ...process.env,
      RESET_ACTIVITY_STARTS_ON: E2E_ACTIVITY_START,
      SEED_WORKING_DAYS: "0,1,2,3,4,5,6",
    },
    cwd: repoRoot,
  });
}
