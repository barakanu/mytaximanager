/**
 * Makes a migrated database ready for the application, in one run.
 *
 * Three steps, each idempotent, in the order a deployment needs them:
 *
 *   1. the application role and its grants (`src/owner/app-role.ts`);
 *   2. the fleet's operating terms — `OPERATION` in `@mtm/domain` — into a
 *      database that has none, leaving the ones a database holds alone
 *      (`src/owner/terms.ts`);
 *   3. the backup role, when `DATABASE_BACKUP_URL` names one
 *      (`src/owner/backup-role.ts`); without it the step says so and succeeds,
 *      so a checkout that does not run the backup service migrates as before.
 *
 * Run after every `prisma migrate deploy`: locally through `pnpm run
 * provision`, on a deployment by the migrate image
 * (docker/migrate-entrypoint.sh). It used to be three scripts and three
 * processes, each loading the same settings and opening its own connection;
 * a step that fails still stops the run, and the ones before it stay done.
 *
 * Needs `DATABASE_ADMIN_URL`, the schema owner, and `DATABASE_URL`, the role
 * the application connects as.
 */
import { OPERATION, withSeedWorkingDays } from "@mtm/domain";
import { provisionAppRole } from "../src/owner/app-role";
import { provisionBackupRole } from "../src/owner/backup-role";
import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";
import { upsertOperatingTerms } from "../src/owner/terms";

await loadCheckoutEnv();

function required(name: "DATABASE_ADMIN_URL" | "DATABASE_URL"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  return value;
}

const adminUrl = required("DATABASE_ADMIN_URL");
const appUrl = required("DATABASE_URL");
const say = (event: string, fields: object = {}) =>
  console.info(JSON.stringify({ event, ...fields }));

const appRole = await provisionAppRole(adminUrl, appUrl);
say("database.appRole.provisioned", appRole);

try {
  // `SEED_WORKING_DAYS`: another first week for a new database, for a fixture
  // that must not depend on the weekday it runs on (`withSeedWorkingDays`).
  const { created } = await upsertOperatingTerms(
    adminUrl,
    withSeedWorkingDays(OPERATION, process.env.SEED_WORKING_DAYS),
  );
  say(
    created ? "database.terms.created" : "database.terms.kept",
    created ? { timeZone: OPERATION.timeZone, currency: OPERATION.currency.code } : {},
  );
} finally {
  await closeOwnerPools();
}

const backupUrl = process.env.DATABASE_BACKUP_URL;
if (!backupUrl) {
  say("database.backupRole.skipped", { reason: "DATABASE_BACKUP_URL is not set" });
} else {
  // The application's role is one the backup role must not be.
  say(
    "database.backupRole.provisioned",
    await provisionBackupRole(adminUrl, backupUrl, [appRole.role]),
  );
}
