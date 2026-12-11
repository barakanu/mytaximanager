/**
 * Which database the integration suite is allowed to write to.
 *
 * `packages/services` truncates every operational table between cases, users
 * included. Pointed at the development database it empties a working dataset
 * without asking, and the loss is silent — the run goes green, and nothing in
 * the output says a database was emptied. It happened on 2026-09-20: a plain
 * `pnpm check` left the development database holding the last test's rows.
 *
 * So the choice of database is made here, once, and it fails closed.
 *
 * The rule is the database NAME. A name ending in `_test` is disposable by
 * convention, by this file, and by `pnpm db:test:setup`, which is the only
 * thing that creates one. Every other name is somebody's data.
 *
 * The fixtures that empty a database by hand — the end-to-end suite, the
 * truncate script — reach a little wider than that, through
 * `isFixtureDisposable`. They are the same decision, made in one place.
 *
 * TypeScript that Node runs as written: `node --test` imports it with no build
 * step (type stripping), and the TypeScript callers — the integration suite's
 * setup, the database scripts, the end-to-end fixtures — import it with its
 * types. So it imports nothing and uses erasable syntax only.
 *
 * Parallel suites clone this database once per worker (`withTestWorkerIndex`,
 * `withFixtureWorkerIndex`). The clones keep the same disposable-name rule.
 */

/** The suffix that marks a database as disposable. */
export const TEST_SUFFIX = "_test";

/**
 * A name marked disposable for a fixture: `test` or `e2e` as one of its words.
 */
const FIXTURE_NAME = /(^|_)(test|e2e)(_|$)/;

/**
 * The database a connection string names, or null when it names none.
 */
export function databaseName(connectionString: string | undefined): string | null {
  if (!connectionString) return null;
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return null;
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  return name === "" ? null : name;
}

/**
 * The same connection string, pointed at another database on the same server.
 */
export function withDatabaseName(connectionString: string, name: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

/**
 * Is this a database the suite may empty?
 */
export function isDisposable(connectionString: string | undefined): boolean {
  const name = databaseName(connectionString);
  return name !== null && name.endsWith(TEST_SUFFIX);
}

/**
 * Is this a database a fixture may empty?
 *
 * Wider than `isDisposable`, deliberately. The integration suite runs on the
 * one database `pnpm db:test:setup` creates, so `_test` is the whole rule
 * there. What empties a database by hand runs in more places: CI's
 * `mytaximanager_e2e_<shard>`, a worktree agent's `mytaximanager_e2e_local`.
 * So the rule here is `test` or `e2e` as an underscore-separated word of the
 * name — which still says no to `mytaximanager`, to `testing` and to `latest`.
 */
export function isFixtureDisposable(connectionString: string | undefined): boolean {
  const name = databaseName(connectionString);
  return name !== null && FIXTURE_NAME.test(name);
}

/**
 * Has the migration history been rewritten under this database's feet?
 *
 * `prisma migrate deploy` only applies what is pending: a database that
 * records migrations no longer on disk is "up to date" as far as it can tell,
 * so a squashed history leaves an old schema in place and the suite runs
 * against guarantees that were never applied. It happened on 2026-09-26, when
 * one baseline replaced 49 folders: seven guarantee tests failed on a database
 * that looked migrated, and every other test passed.
 *
 * A disposable database is therefore rebuilt rather than migrated whenever a
 * name it recorded is gone. Renaming is enough to trigger it; a folder added
 * since is not.
 */
export function historyWasRewritten(
  recorded: readonly string[],
  onDisk: readonly string[],
): boolean {
  const present = new Set(onDisk);
  return recorded.some((name) => !present.has(name));
}

/**
 * The disposable twin of a connection string: the same server, the same
 * credentials, `<database>_test`. Already-disposable strings are returned
 * unchanged, so deriving twice is the same as deriving once.
 */
export function deriveTestUrl(connectionString: string): string {
  const name = databaseName(connectionString);
  if (name === null) {
    throw new Error(`Cannot derive a test database: ${redact(connectionString)} names none.`);
  }
  if (name.endsWith(TEST_SUFFIX)) return connectionString;
  return withDatabaseName(connectionString, `${name}${TEST_SUFFIX}`);
}

function assertWorkerIndex(workerIndex: number): void {
  if (!Number.isInteger(workerIndex) || workerIndex < 0) {
    throw new Error(`Worker index must be a natural number, not ${workerIndex}.`);
  }
}

/** Strip a trailing `_w<n>` (and `_w<n>_test`) so indexing twice is indexing once. */
function stemWithoutWorker(name: string): string {
  if (name.endsWith(TEST_SUFFIX)) {
    return name.slice(0, -TEST_SUFFIX.length).replace(/_w\d+$/, "");
  }
  return name.replace(/_w\d+$/, "");
}

/**
 * The integration suite's database for one worker: `mytaximanager_test` and
 * worker 2 become `mytaximanager_w2_test`. Always ends in `_test`.
 */
export function testWorkerDatabaseName(baseName: string, workerIndex: number): string {
  assertWorkerIndex(workerIndex);
  return `${stemWithoutWorker(baseName)}_w${workerIndex}${TEST_SUFFIX}`;
}

/**
 * The end-to-end suite's database for one worker: its template's whole name,
 * then the worker. `mytaximanager_e2e_5` and worker 0 become
 * `mytaximanager_e2e_5_w0`, `mytaximanager_test` becomes `mytaximanager_test_w0`.
 *
 * The whole name, so that two templates never derive one clone and drop it
 * under each other: moved to a sibling `e2e` name, `mytaximanager_test` shared
 * its clones with a template called `mytaximanager_e2e`. An integration clone
 * ends in `_test` and this one in `_w<n>`, so the two suites still run on the
 * same server without truncating each other.
 */
export function fixtureWorkerDatabaseName(baseName: string, workerIndex: number): string {
  assertWorkerIndex(workerIndex);
  // A trailing `_w<n>` is a worker already named: indexing twice is indexing once.
  return `${baseName.replace(/_w\d+$/, "")}_w${workerIndex}`;
}

/**
 * Point a `_test` connection string at one integration worker's clone.
 */
export function withTestWorkerIndex(connectionString: string, workerIndex: number): string {
  const name = databaseName(connectionString);
  if (name === null) {
    throw new Error(`Cannot derive a worker database: ${redact(connectionString)} names none.`);
  }
  if (!name.endsWith(TEST_SUFFIX)) {
    throw new Error(
      `Refusing to clone ${redact(connectionString)} for an integration worker: ` +
        `its name does not end in "${TEST_SUFFIX}".`,
    );
  }
  return withDatabaseName(connectionString, testWorkerDatabaseName(name, workerIndex));
}

/**
 * Point a fixture connection string at one end-to-end worker's clone.
 */
export function withFixtureWorkerIndex(connectionString: string, workerIndex: number): string {
  const name = databaseName(connectionString);
  if (name === null) {
    throw new Error(`Cannot derive a worker database: ${redact(connectionString)} names none.`);
  }
  if (!FIXTURE_NAME.test(name)) {
    throw new Error(
      `Refusing to clone ${redact(connectionString)} for an end-to-end worker: ` +
        "its name does not mark it disposable.",
    );
  }
  return withDatabaseName(connectionString, fixtureWorkerDatabaseName(name, workerIndex));
}

/** A connection string with its password removed, for an error message. */
export function redact(connectionString: string | undefined): string {
  try {
    const url = new URL(connectionString ?? "");
    return `${url.host}${url.pathname}`;
  } catch {
    return "an unparseable connection string";
  }
}

/**
 * The two connection strings the integration suite runs on.
 *
 * `TEST_DATABASE_URL` wins when it is set. Otherwise `DATABASE_URL` is accepted
 * ONLY when it already names a `_test` database — which is how CI is
 * configured, and the one case where the two cannot be confused.
 */
export function resolveTestDatabaseUrls(env: Readonly<Record<string, string | undefined>>): {
  url: string;
  adminUrl: string;
} {
  const url = pick(env.TEST_DATABASE_URL, env.DATABASE_URL, "TEST_DATABASE_URL", "DATABASE_URL");
  const adminUrl = pick(
    env.TEST_DATABASE_ADMIN_URL,
    env.DATABASE_ADMIN_URL,
    "TEST_DATABASE_ADMIN_URL",
    "DATABASE_ADMIN_URL",
  );

  const name = databaseName(url);
  const adminName = databaseName(adminUrl);
  if (name !== adminName) {
    throw new Error(
      `The test roles point at different databases: ${name} and ${adminName}. ` +
        "The application role and the owner must meet in the same place, or the " +
        "fixtures truncate one database and the assertions read another.",
    );
  }

  return { url, adminUrl };
}

/** The TEST_* variable when it is set, or its counterpart when that one is disposable. */
function pick(
  explicit: string | undefined,
  fallback: string | undefined,
  explicitName: string,
  fallbackName: string,
): string {
  if (explicit) {
    if (!isDisposable(explicit)) {
      throw new Error(
        `${explicitName} points at ${redact(explicit)}, whose name does not end in ` +
          `"${TEST_SUFFIX}". The integration suite truncates every table it finds, ` +
          "so it refuses any database that is not marked disposable. Rename the " +
          "database, or unset the variable and run `pnpm db:test:setup`.",
      );
    }
    return explicit;
  }

  if (fallback !== undefined && isDisposable(fallback)) return fallback;

  throw new Error(
    fallback
      ? `Refusing to run the integration suite against ${redact(fallback)}.\n` +
          `  ${fallbackName} names a database that is not marked disposable, and this\n` +
          "  suite empties every table it finds — it would destroy whatever is in there.\n" +
          "  Create the test database and point the suite at it:\n\n" +
          "      pnpm db:test:setup\n\n" +
          `  That writes ${explicitName} into .env for you.`
      : `Neither ${explicitName} nor ${fallbackName} is set. Copy .env.example to ` +
          ".env, start Postgres (`docker compose -f docker-compose.dev.yml up -d`), " +
          "then run `pnpm db:test:setup`.",
  );
}
