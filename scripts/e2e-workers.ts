/**
 * Ports and connection strings for one Playwright worker.
 *
 * The configuration rewrites the suite onto a disposable database before this
 * is read, so the URLs here are always ones a fixture may empty.
 */

import { withFixtureWorkerIndex } from "./test-database-url";

/** Same id as `@mtm/domain`'s `LEGACY_FLEET_ID` — kept literal so this file stays free of package imports. */
const LEGACY_FLEET_ID = "00000000-0000-7000-8000-000000000001";

export function e2eBasePort(): number {
  const raw = process.env.E2E_PORT ?? "3011";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1) {
    throw new Error(`E2E_PORT must be a positive integer, not ${JSON.stringify(raw)}.`);
  }
  return port;
}

export function e2eOrigin(workerIndex: number): string {
  return `http://127.0.0.1:${e2eBasePort() + workerIndex}`;
}

/**
 * Default `app.fleet_id` on the connection string, matching the Vitest worker
 * bind: what the suite's own helpers read and write the seed fleet's books
 * with. Never the servers' — a deployment's connection names no fleet, and a
 * server that leaned on this default would pass here what a visitor's request
 * gets wrong there.
 */
function withLegacyFleet(connectionString: string): string {
  const url = new URL(connectionString);
  url.searchParams.set("options", `-c app.fleet_id=${LEGACY_FLEET_ID}`);
  return url.toString().replaceAll("+", "%20");
}

export function e2eWorkerUrls(
  env: Readonly<Record<string, string | undefined>>,
  workerIndex: number,
): { url: string; adminUrl: string; serverUrl: string } {
  const url = env.DATABASE_URL;
  const adminUrl = env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("DATABASE_URL is required to run the end-to-end suite");
  if (!adminUrl) {
    throw new Error("DATABASE_ADMIN_URL is required to run the end-to-end suite");
  }
  const workerUrl = withFixtureWorkerIndex(url, workerIndex);
  return {
    url: withLegacyFleet(workerUrl),
    adminUrl: withFixtureWorkerIndex(adminUrl, workerIndex),
    serverUrl: workerUrl,
  };
}
