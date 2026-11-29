import { withOwnerClient } from "./pool";

/**
 * Whether the disposable database has been migrated far enough for the
 * integration suite: the ledger table exists.
 */
export async function ledgerSchemaIsPresent(connectionString: string): Promise<boolean> {
  return withOwnerClient(connectionString, async (client) => {
    const row = await client.query<{ present: boolean }>(
      "SELECT to_regclass('public.ledger_entries') IS NOT NULL AS present",
    );
    return row.rows[0]?.present === true;
  });
}
