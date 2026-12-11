import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { disconnectPrisma } from "@mtm/database";
import {
  cloneDisposableDatabases,
  closeOwnerPools,
  executeAsOwner,
  ledgerSchemaIsPresent,
} from "@mtm/database/owner";
import { servicesIntegrationWorkers } from "../../../../scripts/suite-workers";
import {
  resolveTestDatabaseUrls,
  withTestWorkerIndex,
} from "../../../../scripts/test-database-url";
import { seedActivityStartStatement, seedWeekStatement } from "./seed-week";

/**
 * Runs once, before the first test file.
 *
 * This runs in the MAIN process, where vitest's `test.env` does not reach — so
 * it resolves the test database itself, through the same refusal the config
 * uses. Reading `process.env.DATABASE_URL` here would look at the development
 * database, and the schema check below would pass against it.
 *
 * A database with no schema is the other easy mistake — a fresh clone, a
 * recreated volume — and without this it surfaces as forty failing assertions
 * and a stack trace inside Prisma. The suite refuses to start instead, and
 * says which command fixes it.
 *
 * The week the fixtures are written for is put back last: the table is kept
 * across resets, and the end-to-end suite, which empties a database of its
 * own, leaves it with a week of its own — every day due. So is the activity's
 * start: a database starts on the day it was created, and the fixtures record
 * days long before it.
 *
 * Each Vitest worker then gets a clone of this template, so files can run in
 * parallel without truncating each other.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)), quiet: true });

  const { url: connectionString, adminUrl } = resolveTestDatabaseUrls(process.env);

  if (!(await ledgerSchemaIsPresent(adminUrl))) {
    throw new Error(
      "The test database has no schema. Run `pnpm db:test:setup` (and " +
        `\`pnpm db:generate\`) before the integration tests. It points at ${redact(connectionString)}.`,
    );
  }
  await executeAsOwner(adminUrl, seedWeekStatement());
  await executeAsOwner(adminUrl, seedActivityStartStatement());
  await closeOwnerPools();

  const workers = servicesIntegrationWorkers();
  await cloneDisposableDatabases({
    ownerUrl: adminUrl,
    templateUrl: adminUrl,
    targetUrls: Array.from({ length: workers }, (_, index) => withTestWorkerIndex(adminUrl, index)),
  });

  return async () => {
    await Promise.all([disconnectPrisma(), closeOwnerPools()]);
  };
}

/** The host and database, never the password. */
function redact(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return `${url.host}${url.pathname}`;
  } catch {
    return "an unparseable DATABASE_URL";
  }
}
