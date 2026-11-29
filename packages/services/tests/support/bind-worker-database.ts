/**
 * Point this Vitest worker at its own clone of the test database.
 *
 * Integration files share one Postgres per worker and truncate it. Two files
 * on the same URL empty each other's fixtures. The clone is created in
 * `global-setup.ts`; this file only rewrites the URLs Vitest injected, and it
 * runs first so every later import of `prisma` opens the worker's database.
 *
 * `VITEST_POOL_ID` is 1-based. Indexing twice is indexing once
 * (`withTestWorkerIndex`).
 */

import { withTestWorkerIndex } from "../../../../scripts/test-database-url";

const LEGACY_FLEET_ID = "00000000-0000-7000-8000-000000000001";

const poolId = Number(process.env.VITEST_POOL_ID ?? "1");
const workerIndex = Number.isInteger(poolId) && poolId > 0 ? poolId - 1 : 0;

if (process.env.DATABASE_URL) {
  process.env.DATABASE_URL = withLegacyFleet(
    withTestWorkerIndex(process.env.DATABASE_URL, workerIndex),
  );
}
if (process.env.DATABASE_ADMIN_URL) {
  process.env.DATABASE_ADMIN_URL = withTestWorkerIndex(process.env.DATABASE_ADMIN_URL, workerIndex);
}

function withLegacyFleet(connectionString: string): string {
  const url = new URL(connectionString);
  url.searchParams.set("options", `-c app.fleet_id=${LEGACY_FLEET_ID}`);
  return url.toString().replaceAll("+", "%20");
}
