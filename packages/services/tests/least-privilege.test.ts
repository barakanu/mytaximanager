import { describe, expect, it } from "vitest";
import { db } from "./support/helpers";

/**
 * The application connects as a role that cannot rewrite the database.
 *
 * Every guarantee in this schema is enforced by an object a table's owner may
 * switch off with one statement: `ALTER TABLE ledger_entries DISABLE TRIGGER
 * ALL` and the ledger stops being append-only. While the application connected
 * as the owner — worse, as the bootstrap superuser — those guarantees held
 * against accident and against nothing else.
 *
 * These run on the connection the services themselves use, so they describe
 * what one SQL injection would actually be able to reach.
 */

async function currentRole(): Promise<string> {
  const [row] = await db.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
  return row!.role;
}

describe("the role the application connects as", () => {
  it("is not a superuser and cannot become one", async () => {
    const [row] = await db.$queryRaw<
      {
        rolsuper: boolean;
        rolcreaterole: boolean;
        rolcreatedb: boolean;
        rolbypassrls: boolean;
      }[]
    >`
      SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls
      FROM pg_roles WHERE rolname = current_user
    `;
    expect(row).toEqual({
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
    });
  });

  it("does not own the tables it writes to", async () => {
    const owned = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tableowner = current_user
      ORDER BY tablename
    `;
    expect(owned).toEqual([]);
  });

  it("cannot disable the trigger that keeps the ledger append-only", async () => {
    await expect(
      db.$executeRawUnsafe(`ALTER TABLE "ledger_entries" DISABLE TRIGGER ALL`),
    ).rejects.toThrow(/must be owner/i);
  });

  it("cannot drop a constraint that keeps the figures honest", async () => {
    await expect(
      db.$executeRawUnsafe(`ALTER TABLE "revenues" DROP CONSTRAINT "revenues_split_adds_up"`),
    ).rejects.toThrow(/must be owner/i);
  });

  it("cannot drop a table", async () => {
    await expect(db.$executeRawUnsafe(`DROP TABLE "revenues" CASCADE`)).rejects.toThrow(
      /must be owner/i,
    );
  });

  it("cannot truncate its way around the delete guards", async () => {
    await expect(db.$executeRawUnsafe(`TRUNCATE TABLE "revenues" CASCADE`)).rejects.toThrow(
      /permission denied/i,
    );
  });

  it("cannot create objects of its own in the schema", async () => {
    await expect(db.$executeRawUnsafe(`CREATE TABLE "smuggled" (id text)`)).rejects.toThrow(
      /permission denied/i,
    );
  });

  it("may only append to the journal and the closings", async () => {
    // Behind the triggers, a grant never given: even a trigger dropped by the
    // owner would leave these rows beyond the application's reach. Erasure
    // clears an address and a device on the trail, so UPDATE is granted on
    // those two columns alone (`grants-and-roles.test.ts`): a dropped trigger
    // still cannot rewrite who did what, nor remove a row.
    const [row] = await db.$queryRaw<{ rewritable: string[] }[]>`
      SELECT COALESCE(array_agg(format('%s %s', t, p) ORDER BY t, p), '{}') AS rewritable
      FROM unnest(ARRAY['ledger_entries', 'audit_events', 'period_closings', 'contribution_transfers']) AS t,
           unnest(ARRAY['UPDATE', 'DELETE', 'TRUNCATE']) AS p
      WHERE has_table_privilege(current_user, ('public.' || quote_ident(t))::regclass, p)
    `;
    expect(row!.rewritable).toEqual([]);
    await expect(
      db.$executeRawUnsafe(`UPDATE "ledger_entries" SET amount = amount`),
    ).rejects.toThrow(/permission denied/i);
  });

  it("never deletes a money document", async () => {
    const [row] = await db.$queryRaw<{ deletable: string[] }[]>`
      SELECT COALESCE(array_agg(t.relname::text ORDER BY t.relname), '{}') AS deletable
      FROM pg_class t
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attname = 'voidedAt' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND t.relkind = 'r'
        AND has_table_privilege(current_user, t.oid, 'DELETE')
    `;
    expect(row!.deletable).toEqual([]);
  });

  it("holds no privilege on the migrations, no TEMP, and no TRUNCATE anywhere", async () => {
    const [row] = await db.$queryRaw<
      { migrations: boolean; temp: boolean; truncatable: string[]; memberOf: string[] }[]
    >`
      SELECT
        has_table_privilege(current_user, 'public._prisma_migrations', 'SELECT')
          OR has_table_privilege(current_user, 'public._prisma_migrations', 'INSERT') AS migrations,
        has_database_privilege(current_user, current_database(), 'TEMP') AS temp,
        COALESCE((
          SELECT array_agg(t.relname::text ORDER BY t.relname)
          FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'public' AND t.relkind = 'r'
            -- By oid: a name built from every catalogue row would be resolved
            -- before the schema filter, and fail on a table in pg_catalog.
            AND has_table_privilege(current_user, t.oid, 'TRUNCATE')
        ), '{}') AS truncatable,
        COALESCE((
          SELECT array_agg(r.rolname::text) FROM pg_roles r
          WHERE r.rolname <> current_user AND pg_has_role(current_user, r.oid, 'MEMBER')
            AND r.rolname NOT LIKE 'pg\\_%'
        ), '{}') AS "memberOf"
    `;
    expect(row).toEqual({ migrations: false, temp: false, truncatable: [], memberOf: [] });
    await expect(db.$executeRawUnsafe(`CREATE TEMP TABLE "smuggled" (id text)`)).rejects.toThrow(
      /permission denied/i,
    );
  });

  it("can still do the work the application exists to do", async () => {
    // Read and write on the tables that matter, which is the whole grant.
    await expect(db.ledgerEntry.count()).resolves.toBeGreaterThanOrEqual(0);
    await expect(db.motorcycle.count()).resolves.toBeGreaterThanOrEqual(0);
    expect(await currentRole()).not.toHaveLength(0);
  });
});
