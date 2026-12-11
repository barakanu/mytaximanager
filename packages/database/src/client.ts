import { Pool, type PoolClient } from "pg";
import { PrismaClient } from "./generated/prisma/client";
import { currentActorId } from "./actor-session";
import { withoutCrossRequestBatching } from "./batching";
import { currentFleetId, fleetContextCleared } from "./fleet-session";
import { PrismaPgInTurn } from "./in-turn";

/**
 * The shared database client.
 *
 * Created on first use rather than on import. Importing a module should not
 * require a database: a production build renders pages that never query, and a
 * unit test that touches one function in this package should not have to
 * provide a connection string to load it.
 *
 * It is cached on the global object because a development server reloads
 * modules on every change; without that, each reload would open a new
 * connection pool and eventually exhaust PostgreSQL.
 *
 * Timeouts are deliberate. A hung Postgres must fail the request, not hold a
 * worker forever — the offline queue and Docker restarts handle recovery.
 */

const globalForPrisma = globalThis as unknown as {
  prismaClient?: PrismaClient | undefined;
  prismaPool?: Pool | undefined;
};

/** How long we wait to obtain a connection from the pool (ms). */
const CONNECTION_TIMEOUT_MS = 5_000;
/** How long a single query may run before pg aborts it (ms). */
const QUERY_TIMEOUT_MS = 15_000;
/** How long a session may wait on a lock before aborting (ms). */
const LOCK_TIMEOUT_MS = 5_000;
/** How long an open transaction may sit idle (ms). */
const IDLE_IN_TX_TIMEOUT_MS = 30_000;
/** Idle clients are recycled so a dead TCP session does not linger. */
const IDLE_TIMEOUT_MS = 30_000;
/**
 * Cap for a single Node process talking to Postgres without a pooler.
 * `MTM_PG_POOL_MAX` lowers it where several processes share one server (the
 * suites); anything but a positive integer is the default, since a pool capped
 * at zero or below never hands out a connection.
 */
const DEFAULT_POOL_MAX = 10;
const configuredPoolMax = Number(process.env.MTM_PG_POOL_MAX);
const POOL_MAX =
  Number.isInteger(configuredPoolMax) && configuredPoolMax > 0
    ? configuredPoolMax
    : DEFAULT_POOL_MAX;

function createPool(connectionString: string): Pool {
  // node-pg keeps either the URL's `options=` or `Pool` `options`, not both.
  // Suites stamp `app.fleet_id` on the URL; pull it off and merge with the
  // session guards so RLS still has a default when AsyncLocalStorage is empty.
  const url = new URL(connectionString);
  const optionsFromUrl = url.searchParams.get("options");
  url.searchParams.delete("options");
  const pool = new Pool({
    connectionString: url.toString(),
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    max: POOL_MAX,
    // Client-side abort if the server never answers a query.
    query_timeout: QUERY_TIMEOUT_MS,
    // Session guards: abort long statements, waiting locks, and abandoned
    // transactions so a hung query cannot pin the pool until restart.
    options: [
      optionsFromUrl,
      `-c statement_timeout=${QUERY_TIMEOUT_MS}`,
      `-c lock_timeout=${LOCK_TIMEOUT_MS}`,
      `-c idle_in_transaction_session_timeout=${IDLE_IN_TX_TIMEOUT_MS}`,
    ]
      .filter(Boolean)
      .join(" "),
  });
  pool.on("error", () => undefined);
  return withFleetOnCheckout(pool);
}

/**
 * Each borrowed connection carries the active fleet in `app.fleet_id` and the
 * person in `app.user_id` for the session, so RLS applies to queries that
 * never open an interactive transaction as well as to those that do.
 *
 * Both are written on every checkout. A pooled connection keeps what the last
 * borrower set, so a checkout that names nobody resets them to the
 * connection's own default — empty in a deployment, the fixture's fleet in a
 * suite clone — rather than leave them as they were: the previous request may
 * have been another fleet's, and RLS would have answered for that fleet.
 * After `clearFleet()` the fleet is stamped empty whatever the default.
 */
function withFleetOnCheckout(pool: Pool): Pool {
  const connect = pool.connect.bind(pool) as {
    (): Promise<PoolClient>;
    (callback: (err: Error | undefined, client: PoolClient | undefined) => void): void;
  };
  pool.connect = ((callback?: (err: Error | undefined, client?: PoolClient) => void) => {
    // Capture in the caller's async context before the pool schedules work.
    const fleet = currentFleetId();
    const actor = currentActorId();
    const cleared = fleetContextCleared();
    const apply = async (client: PoolClient) => {
      try {
        if (fleet !== undefined) {
          await client.query("SELECT set_config('app.fleet_id', $1, false)", [fleet]);
        } else if (cleared) {
          await client.query("SELECT set_config('app.fleet_id', '', false)");
        } else {
          await client.query("RESET app.fleet_id");
        }
        if (actor !== undefined) {
          await client.query("SELECT set_config('app.user_id', $1, false)", [actor]);
        } else {
          await client.query("RESET app.user_id");
        }
      } catch (error) {
        client.release(true);
        throw error;
      }
      return client;
    };
    if (typeof callback === "function") {
      connect((err, client) => {
        if (err || !client) {
          callback(err, client);
          return;
        }
        void apply(client).then(
          (stamped) => callback(undefined, stamped),
          (error: Error) => callback(error),
        );
      });
      return;
    }
    return connect().then(apply);
  }) as typeof pool.connect;
  return pool;
}

function clientOn(pool: Pool): PrismaClient {
  return withoutCrossRequestBatching(
    new PrismaClient({
      // A transaction sends its statements one at a time: `in-turn.ts`.
      adapter: new PrismaPgInTurn(pool),
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    }),
  );
}

/**
 * A client of its own on another database (a seed, a second role in a test).
 *
 * `close` ends the pool as well: Prisma's `$disconnect` leaves a pool it was
 * handed open, and its idle connections then keep a one-shot script alive for
 * `IDLE_TIMEOUT_MS` after its work is done.
 */
export function createPrismaClient(connectionString: string): {
  prisma: PrismaClient;
  close: () => Promise<void>;
} {
  const pool = createPool(connectionString);
  const prisma = clientOn(pool);
  return {
    prisma,
    close: async () => {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

function resolveClient(): PrismaClient {
  if (globalForPrisma.prismaClient) return globalForPrisma.prismaClient;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }

  // Kept globally in every environment: one pool per process is the goal, and
  // in production this module is evaluated once anyway.
  const pool = createPool(connectionString);
  globalForPrisma.prismaPool = pool;
  globalForPrisma.prismaClient = clientOn(pool);
  return globalForPrisma.prismaClient;
}

/**
 * A stand-in that builds the real client the first time anything is asked of
 * it. Callers use it exactly as they would the client itself.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    return Reflect.get(resolveClient(), property, receiver);
  },
  has(_target, property) {
    return Reflect.has(resolveClient(), property);
  },
  getPrototypeOf() {
    return Reflect.getPrototypeOf(resolveClient());
  },
});

/** Closes the pool so test runners and one-shot scripts exit cleanly. */
export async function disconnectPrisma(): Promise<void> {
  const client = globalForPrisma.prismaClient;
  const pool = globalForPrisma.prismaPool;
  globalForPrisma.prismaClient = undefined;
  globalForPrisma.prismaPool = undefined;
  if (client) await client.$disconnect();
  if (pool) await pool.end();
}
