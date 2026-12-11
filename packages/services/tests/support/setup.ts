import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { beforeEach } from "vitest";
import { LEGACY_FLEET_ID, enterFleet } from "@mtm/database";

/**
 * Loaded before any test module.
 *
 * The environment has to be in place before the first import, because modules
 * that open a database connection read it at load time. Doing this inside a
 * test file would be too late — its imports have already run by then.
 *
 * The path is resolved from this file rather than the working directory, so the
 * suite behaves the same whether it is started from the repository root or from
 * inside this package.
 */
config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)), quiet: true });

// Every integration test acts on the migrated legacy fleet unless it enters
// another. RLS reads `app.fleet_id` from this store on each connection.
// Set at load as well: a file's `beforeAll` runs before the first `beforeEach`,
// and its fixtures still need a tenant.
enterFleet(LEGACY_FLEET_ID);
beforeEach(() => {
  enterFleet(LEGACY_FLEET_ID);
});
