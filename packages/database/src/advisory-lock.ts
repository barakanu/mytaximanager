import { Client } from "pg";

/**
 * A PostgreSQL session advisory lock, held on a connection of its own.
 *
 * A session lock lives exactly as long as the connection that took it, which
 * is both why it is the right tool for "only one process may do this" and why
 * it cannot come from a pool: a pooled connection is handed to other queries,
 * recycled when idle, and the lock would silently travel with it or vanish.
 * So this opens one dedicated `pg` client, keeps it for as long as the lock is
 * wanted, and watches it.
 *
 * Needs no grant: `pg_try_advisory_lock` is executable by PUBLIC, so the
 * rows-only application role can take one. Advisory locks are scoped to the
 * database, so two deployments on one server do not block each other.
 *
 * Does not survive a transaction-mode connection pooler (PgBouncer and the
 * like), which would multiplex the session. This deployment connects directly.
 */

export interface SessionAdvisoryLock {
  /** Unlocks and closes the connection. Safe to call more than once. */
  release(): Promise<void>;
}

export interface SessionAdvisoryLockOptions {
  readonly connectionString: string;
  /** A 64-bit key every contender agrees on. */
  readonly key: bigint;
  /**
   * Called once if the lock can no longer be vouched for: the connection
   * ended, errored, or stopped answering the heartbeat. By then another
   * process may already hold it, so the caller must stop doing whatever the
   * lock was guarding.
   */
  readonly onLost: (reason: Error) => void;
  /** How often the connection is asked to prove it is alive. */
  readonly heartbeatMs?: number;
  /**
   * How long the server keeps the session once the heartbeat stops arriving.
   * Four heartbeats, and never under a minute, by default.
   */
  readonly idleSessionTimeoutMs?: number;
}

/**
 * Server-side limits on the lock's session.
 *
 * The lock is only as free as PostgreSQL believes the session to be dead, and
 * the client's own keepalive does nothing for that belief. With the server's
 * defaults, a worker whose host vanished held the lock for about two hours
 * (`tcp_keepalives_idle` 7200 s), and a process frozen with its socket still
 * open — stopped, swapped out, stuck in a synchronous loop — held it for ever,
 * because its kernel goes on answering keepalives. So the session carries its
 * own limits: an idle session is ended once the heartbeat has been missing for
 * `idleSessionTimeoutMs`, and a silent peer is given up within a minute. The
 * standby takes over on its next poll.
 */
function lockSessionOptions(idleSessionTimeoutMs: number): string {
  return [
    `-c idle_session_timeout=${Math.round(idleSessionTimeoutMs)}`,
    // Never in a transaction; stated so a future edit that opens one inherits it.
    "-c idle_in_transaction_session_timeout=30000",
    "-c tcp_keepalives_idle=30",
    "-c tcp_keepalives_interval=10",
    "-c tcp_keepalives_count=3",
    // Data written to a peer that never acknowledges it.
    "-c tcp_user_timeout=60000",
  ].join(" ");
}

/** A dead peer is noticed within a heartbeat and this long. */
const HEARTBEAT_TIMEOUT_MS = 5_000;
const CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_HEARTBEAT_MS = 15_000;
const MIN_DEFAULT_IDLE_SESSION_MS = 60_000;

/**
 * Takes the lock if nobody holds it, without waiting.
 *
 * Resolves to `null` when another session holds it. Rejects when the database
 * cannot be reached at all, which the caller should treat as "try again", not
 * as "someone else has it".
 */
export async function tryAcquireSessionAdvisoryLock(
  options: SessionAdvisoryLockOptions,
): Promise<SessionAdvisoryLock | null> {
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const idleSessionTimeoutMs =
    options.idleSessionTimeoutMs ?? Math.max(heartbeatMs * 4, MIN_DEFAULT_IDLE_SESSION_MS);
  // A URL may already carry `options=` (the suite stamps `app.fleet_id`);
  // node-pg keeps one or the other, so merge them onto the Client config.
  const url = new URL(options.connectionString);
  const optionsFromUrl = url.searchParams.get("options");
  url.searchParams.delete("options");
  const client = new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    // TCP keepalive notices a peer that vanished without a FIN; the heartbeat
    // below notices one that is connected but no longer answering.
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    query_timeout: HEARTBEAT_TIMEOUT_MS,
    application_name: "mtm-advisory-lock",
    options: [optionsFromUrl, lockSessionOptions(idleSessionTimeoutMs)].filter(Boolean).join(" "),
  });

  const session: {
    /** True from the moment the lock is ours until it is released or lost. */
    held: boolean;
    heartbeat?: ReturnType<typeof setInterval>;
  } = { held: false };

  const lose = (reason: Error) => {
    // Before acquisition a failure reaches the caller as a rejection instead.
    if (!session.held) return;
    session.held = false;
    clearInterval(session.heartbeat);
    // The connection is no longer trusted either way; closing it also makes
    // sure a half-alive session does not keep the lock from a successor.
    void client.end().catch(() => undefined);
    options.onLost(reason);
  };

  // Registered before connecting: an error with no listener would crash the
  // process instead of reaching the caller.
  client.on("error", (error) => lose(error));
  client.on("end", () => lose(new Error("advisory_lock_connection_ended")));

  try {
    await client.connect();
    const { rows } = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock($1::bigint) AS acquired",
      [options.key.toString()],
    );
    if (!rows[0]?.acquired) {
      await client.end().catch(() => undefined);
      return null;
    }
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
  session.held = true;

  session.heartbeat = setInterval(() => {
    client.query("SELECT 1").catch((error: unknown) => {
      lose(error instanceof Error ? error : new Error("advisory_lock_heartbeat_failed"));
    });
  }, heartbeatMs);
  // The open connection already keeps the process alive; the timer need not.
  session.heartbeat.unref();

  return {
    async release() {
      if (!session.held) return;
      session.held = false;
      clearInterval(session.heartbeat);
      try {
        await client.query("SELECT pg_advisory_unlock($1::bigint)", [options.key.toString()]);
      } finally {
        // Closing the session releases the lock regardless; the explicit unlock
        // only makes the release visible before the socket is gone.
        await client.end().catch(() => undefined);
      }
    },
  };
}
