/**
 * Creates the database the integration suite is allowed to empty, and migrates it.
 *
 * `packages/services` truncates every operational table between cases. Until
 * 2026-09-20 it did that to whatever `DATABASE_URL` pointed at, which on a
 * developer's machine is the development database — a `pnpm check` emptied it
 * silently and the run went green. `scripts/test-database-url.ts` now refuses
 * any database whose name does not end in `_test`; this script is what creates
 * the one that does.
 *
 * Idempotent: run it as often as you like. It creates the database if it is
 * missing, migrates it, provisions the roles, and records the two URLs in
 * `.env` so the refusal never fires again in the local environment.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { resolveTool } from "../../../scripts/lib/resolve-tool";
// The repository's single source of truth for "which database may be emptied",
// shared with packages/services/vitest.config.ts and tested by `pnpm test:tooling`.
import {
  databaseName,
  deriveTestUrl,
  historyWasRewritten,
  redact,
  withDatabaseName,
} from "../../../scripts/test-database-url";
import { loadCheckoutEnv } from "../src/owner/env";

const ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));
await loadCheckoutEnv();

const appUrl = process.env.DATABASE_URL;
const ownerUrl = process.env.DATABASE_ADMIN_URL;
if (!appUrl || !ownerUrl) {
  throw new Error(
    "DATABASE_URL and DATABASE_ADMIN_URL must both be set. Copy .env.example to .env first.",
  );
}

const testAppUrl: string = process.env.TEST_DATABASE_URL ?? deriveTestUrl(appUrl);
const testOwnerUrl: string = process.env.TEST_DATABASE_ADMIN_URL ?? deriveTestUrl(ownerUrl);
const derivedName = databaseName(testOwnerUrl);
if (derivedName === null) {
  // Only reachable through a hand-written TEST_DATABASE_ADMIN_URL: everything
  // deriveTestUrl returns names a database, or it throws first.
  throw new Error(
    `TEST_DATABASE_ADMIN_URL names no database: ${redact(testOwnerUrl)}. ` +
      "It must end in /<database>, and that name must end in _test.",
  );
}
// Re-bound so the type survives into the functions below: a narrowing does not
// follow a hoisted declaration to where it is called.
const name: string = derivedName;

await createDatabaseIfMissing();
await rebuildIfHistoryWasRewritten();
migrate();
recordInEnv();

console.info(`\n✔ ${name} is ready. The integration suite runs there, and nowhere else.`);

/**
 * CREATE DATABASE cannot run inside a transaction and has no IF NOT EXISTS, so
 * it is asked for and the "already there" answer is read as success.
 */
async function createDatabaseIfMissing(): Promise<void> {
  // The maintenance database: connecting to the one being created is not an option.
  const client = new Client({ connectionString: withDatabaseName(testOwnerUrl, "postgres") });
  await client.connect();
  try {
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (existing.rowCount === 1) {
      console.info(`· ${name} already exists`);
      return;
    }
    // The name comes from our own derivation, never from a request, but it is
    // still an identifier being spliced into DDL — quote it as one.
    await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    console.info(`· created ${name}`);
  } finally {
    await client.end();
  }
}

/**
 * Empties the database when it has applied a migration that is no longer on
 * disk.
 *
 * `prisma migrate deploy` applies what is pending and nothing else, so a
 * database whose recorded history has been rewritten — the 49 folders replaced
 * by one baseline on 2026-09-27 — reports itself up to date while holding the
 * old schema. The suite then runs against guarantees that were never applied:
 * on 2026-09-26 seven of them failed and 873 tests passed, which is the worst
 * way to learn it. Dropping the schema is safe here and nowhere else: this
 * script only ever names a database whose name ends in `_test`.
 */
async function rebuildIfHistoryWasRewritten(): Promise<void> {
  const onDisk = readdirSync(fileURLToPath(new URL("../prisma/migrations", import.meta.url)), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  const client = new Client({ connectionString: testOwnerUrl });
  await client.connect();
  try {
    const table = await client.query<{ present: string | null }>(
      "SELECT to_regclass('public._prisma_migrations')::text AS present",
    );
    if (table.rows[0]?.present === null) return;

    const applied = await client.query<{ migration_name: string }>(
      "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL",
    );
    const recorded = applied.rows.map((row) => row.migration_name);
    if (!historyWasRewritten(recorded, onDisk)) return;

    const gone = recorded.filter((migration) => !onDisk.includes(migration));
    console.info(
      `· ${name} has applied ${gone.length} migration(s) that are no longer on disk ` +
        `(${gone[0]}${gone.length > 1 ? ", …" : ""}); rebuilding it from the current history`,
    );
    await client.query("DROP SCHEMA public CASCADE");
    await client.query("CREATE SCHEMA public");
  } finally {
    await client.end();
  }
}

/** The same migration path production takes, aimed at the test database. */
function migrate(): void {
  console.info(`· migrating ${redact(testOwnerUrl)}`);
  const result = spawnSync(resolveTool("pnpm"), ["run", "migrate:deploy"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: testAppUrl, DATABASE_ADMIN_URL: testOwnerUrl },
  });
  if (result.status !== 0) {
    throw new Error(`migrate:deploy failed against ${redact(testOwnerUrl)}`);
  }
}

/** Writes the pair into .env, once, so the suite needs no arguments. */
function recordInEnv(): void {
  const current = readFileSync(ENV_PATH, "utf8");
  const missing = (
    [
      ["TEST_DATABASE_URL", testAppUrl],
      ["TEST_DATABASE_ADMIN_URL", testOwnerUrl],
    ] as const
  ).filter(([key]) => !new RegExp(`^${key}=`, "m").test(current));

  if (missing.length === 0) {
    console.info("· .env already names the test database");
    return;
  }

  const block = [
    "",
    "# Where the integration suite runs. Written by `pnpm db:test:setup`.",
    "# The suite truncates every table it finds, so it refuses any database whose",
    "# name does not end in _test (scripts/test-database-url.ts).",
    ...missing.map(([key, value]) => `${key}="${value}"`),
    "",
  ].join("\n");
  appendFileSync(ENV_PATH, block);
  console.info(`· wrote ${missing.map(([key]) => key).join(" and ")} into .env`);
}
