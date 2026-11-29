/**
 * Opens the first manager on an empty production database.
 *
 * Locally:
 *   pnpm account:bootstrap --name "Ada Lovelace" --username ada
 *
 * On a deployment, from the migrate image (holds DATABASE_ADMIN_URL):
 *   docker compose run --rm migrate node bootstrap-manager.js \
 *     --name "Ada Lovelace" --username ada
 *
 * Prints the temporary password once. The manager must choose their own at
 * the next sign-in. Refuses when any account already exists.
 */
import { parseArgs } from "node:util";
import { BootstrapManagerRefused, bootstrapFirstManager } from "../src/owner/bootstrap-manager";
import { loadCheckoutEnv } from "../src/owner/env";
import { closeOwnerPools } from "../src/owner/pool";

await loadCheckoutEnv();

const USAGE =
  "Usage: bootstrap-manager --name <display-name> (--username <handle> | --email <address>) [--locale fr]";

const argv = process.argv.slice(2).filter((arg) => arg !== "--");

const { values } = parseArgs({
  args: argv,
  options: {
    name: { type: "string" },
    username: { type: "string" },
    email: { type: "string" },
    locale: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
  strict: true,
});

if (values.help || !values.name || (!values.username && !values.email)) {
  console.error(USAGE);
  process.exit(values.help ? 0 : 2);
}

const connectionString = process.env.DATABASE_ADMIN_URL;
if (!connectionString) {
  console.error(
    "DATABASE_ADMIN_URL is not set. This script runs as the schema owner, never as the application.",
  );
  process.exit(2);
}

try {
  const opened = await bootstrapFirstManager(connectionString, {
    name: values.name,
    username: values.username,
    email: values.email,
    locale: values.locale,
  });
  console.error(JSON.stringify({ event: "account.bootstrap", userId: opened.userId }));
  console.info(`Temporary password: ${opened.temporaryPassword}`);
  console.error(
    "Shown once, and valid for 72 hours. Sign in and choose a password before anything else opens.",
  );
} catch (error) {
  if (error instanceof BootstrapManagerRefused) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await closeOwnerPools();
}
