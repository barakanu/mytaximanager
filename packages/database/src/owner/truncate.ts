import { withOwnerClient } from "./pool";

/**
 * Empties operational tables for integration tests and e2e fixtures.
 *
 * Uses a dedicated `pg` connection (not Prisma's interactive transaction) so
 * `set_config(..., true)` and `TRUNCATE` share one session. Append-only tables
 * refuse TRUNCATE unless `mtm.allow_fixture_truncate` is on for that transaction.
 *
 * One TRUNCATE naming every table, rather than one per table: PostgreSQL takes
 * the locks together and rebuilds the files once, and a single statement cannot
 * deadlock against itself over the foreign keys between them.
 *
 * The tables are read from the schema rather than listed by hand. A list kept
 * here missed the tables added after it — sales, payouts, closings — and a
 * table a reset forgets is rows that leak from one test into the next.
 * Everything is emptied except what describes the deployment rather than its
 * books: the migrations applied, the locales shipped, the fleets,
 * the operating terms, the working week they seed, the settings a manager tunes
 * and whether the platform requires a second factor. A test that
 * sets a week of its own puts the seeded one back when it is done; a fixture
 * that seeds a week of its own empties it too (`includeWorkingWeeks`), and the
 * seed writes the new one.
 *
 * A fixture that records past days moves the activity's first day back to
 * `activityStartsOn` with the same transaction: kept like the rest of the
 * terms, the start a new database is given is the day it was created, and
 * every day a fixture writes before it would be refused. Once the books are
 * empty no fact holds the start, so any day may be set.
 */

const KEPT = [
  "_prisma_migrations",
  "locales",
  "fleets",
  "operations",
  "working_weeks",
  "fleet_settings",
  "platform_settings",
];

/** Built once per database and user choice: the schema does not change under a run. */
const statements = new Map<string, string>();

async function truncateStatement(
  connectionString: string,
  includeUsers: boolean,
  includeWorkingWeeks: boolean,
  query: (sql: string, values: unknown[]) => Promise<{ rows: { tablename: string }[] }>,
): Promise<string> {
  const key = `${connectionString}${includeUsers}${includeWorkingWeeks}`;
  const known = statements.get(key);
  if (known) return known;

  const kept = [
    ...KEPT.filter((table) => !includeWorkingWeeks || table !== "working_weeks"),
    ...(includeUsers ? [] : ["users"]),
  ];
  const { rows } = await query(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND NOT (tablename = ANY($1::text[]))
      ORDER BY tablename`,
    [kept],
  );
  const statement = `TRUNCATE TABLE ${rows
    .map((row) => `"${row.tablename.replaceAll('"', '""')}"`)
    .join(", ")} RESTART IDENTITY CASCADE`;
  statements.set(key, statement);
  return statement;
}

export async function truncateOperationalTables(options: {
  readonly connectionString: string;
  readonly includeUsers?: boolean;
  /** The weeks too, for a fixture whose seed writes its own first week. */
  readonly includeWorkingWeeks?: boolean;
  /** The activity's first day the fixture records from, `YYYY-MM-DD`. */
  readonly activityStartsOn?: string;
}): Promise<void> {
  await withOwnerClient(options.connectionString, async (client) => {
    const statement = await truncateStatement(
      options.connectionString,
      options.includeUsers ?? false,
      options.includeWorkingWeeks ?? false,
      (sql, values) => client.query<{ tablename: string }>(sql, values),
    );
    try {
      await client.query("BEGIN");
      await client.query(`SELECT set_config('mtm.allow_fixture_truncate', 'on', true)`);
      await client.query(statement);
      if (options.activityStartsOn) {
        await client.query(`UPDATE "operations" SET "activityStartsOn" = $1::date`, [
          options.activityStartsOn,
        ]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  });
}
