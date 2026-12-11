/**
 * Development seed — the fleet's operating terms and the four accounts of
 * `SEED_ACCOUNTS`, on an empty fleet ready for first entry.
 *
 * Override SEED_PASSWORD in `.env` before running against anything that is not
 * a local database. The default is for docker-compose.dev.yml only.
 *
 * It writes the accounts as the application role, so it runs on a database
 * that has been provisioned: `pnpm db:migrate` and `pnpm db:deploy` both end
 * with it, and `pnpm db:reset` provisions before it seeds.
 */

import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";
import { seedPlaceholders } from "./seed-placeholders";

await loadCheckoutEnv();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}
const owner = process.env.DATABASE_ADMIN_URL;
if (!owner) {
  throw new Error("DATABASE_ADMIN_URL is not set");
}

try {
  await seedPlaceholders({
    applicationUrl: connectionString,
    ownerUrl: owner,
    password: process.env.SEED_PASSWORD ?? "changeme-local-only",
    ...(process.env.SEED_WORKING_DAYS ? { workingDays: process.env.SEED_WORKING_DAYS } : {}),
  });
} catch (error: unknown) {
  console.error(error);
  if (String(error).includes("42501")) {
    console.error(
      "\nThe application role holds no grant on this database. Provision it first: " +
        "`pnpm db:deploy`, or `pnpm --filter @mtm/database run provision`.",
    );
  }
  process.exitCode = 1;
} finally {
  await closeOwnerPools();
}
