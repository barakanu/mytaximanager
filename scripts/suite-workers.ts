/**
 * How many isolated workers a suite may start.
 *
 * Each worker needs its own disposable database (and, for Playwright, its own
 * standalone server). GitHub's `ubuntu-latest` is two vCPU and about 7 GiB, so
 * CI stays at two workers per job and shards across jobs instead. A developer
 * machine is allowed to use every core, up to a cap that keeps Postgres's
 * connection slots and a set of Chromium processes in bounds.
 *
 * `MTM_TEST_WORKERS` overrides both, so a job can pin the number.
 *
 * TypeScript that Node runs as written (`node --test`): erasable syntax, no
 * default export.
 */

import { availableParallelism } from "node:os";

function parsedOverride(): number | undefined {
  const raw = process.env.MTM_TEST_WORKERS;
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`MTM_TEST_WORKERS must be a positive integer, not ${JSON.stringify(raw)}.`);
  }
  return value;
}

/**
 * Worker count for one suite: an explicit override, or two under CI, or the
 * machine's parallelism capped.
 */
export function suiteWorkerCount(cap: number, ciDefault = 2): number {
  const override = parsedOverride();
  if (override !== undefined) return override;
  if (process.env.CI) return ciDefault;
  return Math.max(1, Math.min(cap, availableParallelism()));
}

/** Integration files: one Postgres database each, no Chromium. */
export function servicesIntegrationWorkers(): number {
  return suiteWorkerCount(8);
}

/**
 * End-to-end files: a Chromium and a Next server each. Capped below the
 * integration suite so eight browsers and eight Node servers do not fight the
 * integration suite if both are started on the same machine.
 */
export function endToEndWorkers(): number {
  return suiteWorkerCount(6);
}
