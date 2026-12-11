/**
 * Empties a disposable database and writes the placeholder accounts again.
 *
 * One process, for the end-to-end suite: the previous two `pnpm` invocations
 * paid the workspace's start-up on every spec file.
 */

import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";
import { truncateOperationalTables } from "../src/owner/truncate";
import { isFixtureDisposable, redact } from "../../../scripts/test-database-url";
import { seedPlaceholders } from "../prisma/seed-placeholders";

await loadCheckoutEnv();

const applicationUrl = process.env.DATABASE_URL;
const ownerUrl = process.env.DATABASE_ADMIN_URL;
if (!applicationUrl) throw new Error("DATABASE_URL is not set");
if (!ownerUrl) throw new Error("DATABASE_ADMIN_URL is not set");

if (process.env.NODE_ENV === "production" && process.env.ALLOW_DESTRUCTIVE !== "yes") {
  throw new Error("Refusing to reset a production database. Set ALLOW_DESTRUCTIVE=yes.");
}

// Both names, as the end-to-end fixture checks them: the owner's is the database
// emptied, the application's the one the accounts are written into, and a pair
// that disagrees would empty one database and seed another.
for (const url of [ownerUrl, applicationUrl]) {
  if (!isFixtureDisposable(url) && process.env.ALLOW_DESTRUCTIVE !== "yes") {
    throw new Error(`Refusing to reset ${redact(url)}: its name does not mark it disposable.`);
  }
}

const activityStartsOn = process.env.RESET_ACTIVITY_STARTS_ON || undefined;

try {
  await truncateOperationalTables({
    connectionString: ownerUrl,
    includeUsers: true,
    includeWorkingWeeks: true,
    ...(activityStartsOn ? { activityStartsOn } : {}),
  });
  await seedPlaceholders({
    applicationUrl,
    ownerUrl,
    password: process.env.SEED_PASSWORD ?? "changeme-local-only",
    ...(process.env.SEED_WORKING_DAYS ? { workingDays: process.env.SEED_WORKING_DAYS } : {}),
  });
} finally {
  await closeOwnerPools();
}
