/**
 * Break-glass: a temporary password for an account locked out with nobody to
 * reset it — the fleet's only manager, typically.
 *
 * Locally:
 *   pnpm account:reset-password <username-or-email>
 *
 * On a deployment, from the one-shot migrate image, which already holds the
 * owner's connection string:
 *   docker compose run --rm migrate node reset-password.js <username-or-email>
 *
 * Prints the temporary password once. The account's sessions, trusted devices
 * and unlock code are closed, and its next sign-in reaches the change-password
 * screen and nothing else. The reset is recorded in the audit trail.
 *
 * Needs `DATABASE_ADMIN_URL`: the owner's credential is the proof that whoever
 * runs this could already do anything to the database.
 */
import { parseArgs } from "node:util";
import { BreakGlassRefused, resetPasswordAsOwner } from "../src/owner/break-glass";
import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";

await loadCheckoutEnv();

const USAGE = "Usage: reset-password <username-or-email>";

const { positionals } = parseArgs({ allowPositionals: true, strict: true });
const identifier = positionals[0];
if (!identifier || positionals.length !== 1) {
  console.error(USAGE);
  process.exit(2);
}

const connectionString = process.env.DATABASE_ADMIN_URL;
if (!connectionString) {
  console.error(
    "DATABASE_ADMIN_URL is not set. This script runs as the schema owner, never as the application.",
  );
  process.exit(2);
}

try {
  const reset = await resetPasswordAsOwner(connectionString, identifier);
  // Structured on stderr for a log; the password alone on stdout, so it can be
  // read without being captured by whatever collects the logs.
  console.error(
    JSON.stringify({ event: "account.password.breakGlassReset", userId: reset.userId }),
  );
  if (!reset.isActive) {
    console.error(
      "Warning: this account is deactivated. Reactivate it from another manager account, " +
        "or it still cannot sign in.",
    );
  }
  console.info(`Temporary password: ${reset.temporaryPassword}`);
  console.error(
    "Shown once, and valid for 72 hours. The holder must choose their own password at " +
      "the next sign-in; every session, trusted device and unlock code of the account " +
      "has been closed.",
  );
} catch (error) {
  if (error instanceof BreakGlassRefused) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await closeOwnerPools();
}
