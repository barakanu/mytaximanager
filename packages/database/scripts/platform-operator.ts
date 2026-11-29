/**
 * Names who runs the platform: the accounts the operator's console (`/admin`)
 * opens to. The console is where fleets are followed, payments confirmed and
 * trials extended; this script only says who may open it.
 *
 * Locally:
 *   pnpm operator:grant <username-or-email>
 *   pnpm operator:revoke <username-or-email>
 *   pnpm operator:list
 *
 * On a deployment, from the one-shot migrate image:
 *   docker compose run --rm migrate node platform-operator.js grant <username-or-email>
 *
 * Needs `DATABASE_ADMIN_URL`: the application can read the list, never write it.
 */
import { parseArgs } from "node:util";
import { loadCheckoutEnv } from "../src/owner/env";
import {
  PlatformOperatorRefused,
  grantPlatformOperatorAsOwner,
  listPlatformOperatorsAsOwner,
  revokePlatformOperatorAsOwner,
} from "../src/owner/platform-operators";
import { closeOwnerPools } from "../src/owner/pool";

await loadCheckoutEnv();

const USAGE = "Usage: platform-operator grant|revoke <username-or-email> | platform-operator list";

const { positionals } = parseArgs({ allowPositionals: true, strict: true });
const [command, identifier] = positionals;

const connectionString = process.env.DATABASE_ADMIN_URL;
if (!connectionString) {
  console.error(
    "DATABASE_ADMIN_URL is not set. This script runs as the schema owner, never as the application.",
  );
  process.exit(2);
}

try {
  if (command === "list" && positionals.length === 1) {
    const operators = await listPlatformOperatorsAsOwner(connectionString);
    console.log(["userId", "username", "email", "name", "since"].join("\t"));
    for (const row of operators) {
      console.log(
        [
          row.userId,
          row.username ?? "—",
          row.email ?? "—",
          row.name,
          row.createdAt.toISOString().slice(0, 10),
        ].join("\t"),
      );
    }
  } else if (command === "grant" && identifier && positionals.length === 2) {
    const granted = await grantPlatformOperatorAsOwner(connectionString, identifier);
    console.error(JSON.stringify({ event: "platform.operator.granted", ...granted }));
  } else if (command === "revoke" && identifier && positionals.length === 2) {
    const revoked = await revokePlatformOperatorAsOwner(connectionString, identifier);
    console.error(JSON.stringify({ event: "platform.operator.revoked", revoked }));
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  if (error instanceof PlatformOperatorRefused) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await closeOwnerPools();
}
