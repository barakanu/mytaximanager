import { LEGACY_FLEET_ID } from "../fleets";
import { withOwnerClient } from "./pool";

/**
 * Runs one statement as the schema owner.
 *
 * The application role owns nothing and holds no TRUNCATE, so a guarantee that
 * only bites an owner — the truncate triggers, say — cannot be exercised from
 * the connection the services use. A test that tried would prove the grant was
 * missing and never reach the trigger it meant to check.
 *
 * The connection is pooled and the session is discarded afterwards, so a
 * statement that changed a session setting cannot reach the next caller.
 *
 * Fixtures and tests only. Nothing in `packages/services` may reach for this:
 * the whole point of two roles is that the application never holds the owner's.
 *
 * The legacy fleet is set on the session so a bare INSERT that relies on
 * `DEFAULT current_fleet()` (as the application writers do) lands in that
 * fleet rather than failing NOT NULL.
 */
export async function executeAsOwner(connectionString: string, statement: string): Promise<void> {
  await withOwnerClient(connectionString, async (client) => {
    try {
      // Session-scoped: `true` would end with this statement's implicit
      // transaction and leave the next one without a fleet.
      await client.query("SELECT set_config('app.fleet_id', $1, false)", [LEGACY_FLEET_ID]);
      await client.query(statement);
    } finally {
      // Cheaper than a fresh handshake, and leaves the session as clean as one.
      await client.query("DISCARD ALL").catch(() => undefined);
    }
  });
}
