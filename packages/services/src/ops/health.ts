import { prisma } from "@mtm/database";
import { errorName } from "@mtm/domain/errors";
import { log } from "@mtm/platform/observability";
import { isStorageConfigured, storageIsReachable } from "@mtm/platform/storage";
import { stuckObjectDeletions } from "../evidence/object-deletions";

/**
 * Readiness of the process for traffic.
 *
 * Liveness is "the HTTP server answers". Readiness is "the database answers",
 * which is what a health check must fail on: serving pages that cannot read
 * the ledger is worse than restarting.
 *
 * Object storage is optional. When it is configured, the probe is reported
 * but does not fail the check — the ledger still works without photographs.
 */

export interface Readiness {
  readonly ok: boolean;
  readonly database: boolean;
  readonly storage: boolean | null;
  /**
   * Queued object deletions the store keeps refusing (`stuckObjectDeletions`).
   * Reported, never failing the check: restarting the app would not help. Null
   * when the database could not say — which is not zero, and is logged as
   * `storage.delete.countUnreadable`. A reader of this field that collapses
   * null into 0 turns "nobody could say" into "nothing is stuck".
   */
  readonly stuckObjectDeletions: number | null;
}

/**
 * How long a storage verdict is reused.
 *
 * The database probe is a `SELECT 1` on a pooled connection and is answered in
 * under a millisecond, so it runs every time. The storage probe is an HTTP
 * round trip to another host, and this endpoint is what a container runtime
 * hits on a timer and a load balancer hits on every instance — a probe that
 * cost a request to a second service would be a way to take that service down
 * by asking often enough whether it was up.
 *
 * Matched to the HEALTHCHECK interval, so an outage is still seen within one
 * cycle of the thing that will act on it.
 */
const STORAGE_PROBE_TTL_MS = 30_000;

let storageVerdict: { value: boolean; at: number } | undefined;
let storageProbe: Promise<boolean> | undefined;

async function storageIsUp(now: number): Promise<boolean> {
  if (storageVerdict && now - storageVerdict.at < STORAGE_PROBE_TTL_MS) {
    return storageVerdict.value;
  }
  // A burst of probes shares one request rather than each starting its own.
  storageProbe ??= storageIsReachable()
    .then((value) => {
      // Aged from the instant it was asked for: a slow probe's verdict
      // expires a little early, never late.
      storageVerdict = { value, at: now };
      return value;
    })
    .finally(() => {
      storageProbe = undefined;
    });
  return storageProbe;
}

/** For tests, which change the storage settings between cases. */
export function resetStorageProbeCache(): void {
  storageVerdict = undefined;
  storageProbe = undefined;
}

export async function readiness(now: number = Date.now()): Promise<Readiness> {
  const [database, storage, stuck] = await Promise.all([
    databaseIsReachable(),
    isStorageConfigured() ? storageIsUp(now) : Promise.resolve(null),
    stuckDeletionsOrNull(),
  ]);
  return { ok: database, database, storage, stuckObjectDeletions: stuck };
}

async function databaseIsReachable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

/**
 * How many deletions are stuck, or null when the count could not be read.
 *
 * Null rather than a failed check: a count the database will not answer while
 * `SELECT 1` still returns is a slow or locked table, and restarting the
 * process would not help. But it is not zero either, and it is not nothing:
 * the reason is logged here, beside its siblings in `storage.delete.*`, so
 * "nobody could say" leaves a line behind instead of passing for "all clear".
 */
async function stuckDeletionsOrNull(): Promise<number | null> {
  try {
    return await stuckObjectDeletions();
  } catch (error) {
    log("error", "storage.delete.countUnreadable", { error: errorName(error) });
    return null;
  }
}
