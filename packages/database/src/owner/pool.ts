import { Pool, type PoolClient } from "pg";

/**
 * Pooled connections for the schema owner.
 *
 * Fixtures and maintenance scripts run as the owner, never the application.
 * Each of those calls used to open a TCP connection, authenticate, run one
 * statement and hang up — a handshake per test, several hundred over a suite,
 * for work that takes a millisecond once the connection exists.
 *
 * The pool is keyed by connection string and lives for the process. Anything
 * that opens one must close it: `closeOwnerPools` is what a test runner's
 * teardown calls so the process exits instead of waiting on idle sockets.
 *
 * Deliberately not exported from the package index. `packages/services` must
 * never reach the owner — the triggers that keep the ledger append-only are
 * only worth something while the application cannot disable them.
 */

const pools = new Map<string, Pool>();

function poolFor(connectionString: string): Pool {
  const existing = pools.get(connectionString);
  if (existing) return existing;
  const pool = new Pool({
    connectionString,
    // Fixtures are serial by nature: one truncate at a time, per database.
    max: 1,
    idleTimeoutMillis: 0,
    allowExitOnIdle: false,
  });
  // A pool that throws on an idle client error takes the whole runner down.
  pool.on("error", () => undefined);
  pools.set(connectionString, pool);
  return pool;
}

/** Borrows an owner connection, returning it whatever happens. */
export async function withOwnerClient<T>(
  connectionString: string,
  use: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await poolFor(connectionString).connect();
  try {
    return await use(client);
  } finally {
    client.release();
  }
}

/** Closes every owner pool this process opened. Call it from a test teardown. */
export async function closeOwnerPools(): Promise<void> {
  const open = [...pools.values()];
  pools.clear();
  await Promise.all(open.map((pool) => pool.end()));
}
