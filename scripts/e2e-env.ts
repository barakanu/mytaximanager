/**
 * Environment the end-to-end suite and its servers share.
 *
 * Playwright may run global setup in another process: a rewrite that only
 * happened in the configuration file would leave the servers on the
 * development database. Callers load `.env` first, then this, then the seed
 * password (the configuration file does that; it sits in `apps/web` and can
 * import the domain).
 */

import { isFixtureDisposable } from "./test-database-url";

export function applyE2eEnvOverrides(): void {
  for (const role of ["DATABASE_URL", "DATABASE_ADMIN_URL"] as const) {
    if (isFixtureDisposable(process.env[role])) continue;
    const disposable = process.env[`E2E_${role}`] ?? process.env[`TEST_${role}`];
    if (disposable) process.env[role] = disposable;
  }

  if (!process.env.PLAYWRIGHT_BASE_URL && process.env.STORAGE_ENDPOINT) {
    process.env.STORAGE_PUBLIC_URL =
      process.env.E2E_STORAGE_PUBLIC_URL ?? process.env.STORAGE_ENDPOINT;
  }
}
