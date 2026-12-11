import { beforeEach, describe, expect, it } from "vitest";
import {
  asOwner,
  createManager,
  createMotorcycle,
  db,
  literal,
  resetDatabase,
  writtenRevenue,
} from "../support/helpers";

/**
 * Who may do what, and which functions are still standing.
 *
 * Every guarantee in this schema is an object the table's owner could switch
 * off, so the application connects as a role that owns nothing and holds only
 * the grants its work needs. `least-privilege.test.ts` proves what that role
 * cannot do at all; this proves the map itself — the privileges each table
 * hands out — and that no function has been left behind guarding nothing.
 */
beforeEach(resetDatabase);

describe("the functions behind the guarantees", () => {
  it("each name the schema they run in", async () => {
    // A function resolving "period_closings" through the caller's search path
    // reads whichever table the caller put first. Every function the schema
    // defines pins its own; a migration adding one pins it too.
    const unpinned = await db.$queryRaw<{ name: string }[]>`
      SELECT p.proname AS name
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.prokind = 'f'
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
          WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
        )
        AND NOT COALESCE(p.proconfig, '{}') @> ARRAY['search_path=public, pg_temp']
      ORDER BY 1
    `;
    expect(unpinned).toEqual([]);
  });

  it("each still guard a table", async () => {
    // A migration that drops a table drops its triggers with it, and not the
    // functions they called: those go by name, or they stay behind as rules
    // about tables that no longer exist.
    const idle = await db.$queryRaw<{ name: string }[]>`
      SELECT p.proname AS name
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.prorettype = 'trigger'::regtype
        AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgfoid = p.oid)
      ORDER BY 1
    `;
    expect(idle).toEqual([]);
  });
});

describe("the grants say exactly what the application may do", () => {
  /**
   * The provisioner proves its own map at deploy time and nothing proves it
   * afterwards: a database provisioned last week, a grant given by hand, and
   * the suite stays green while the application can rewrite a fiche. These
   * read the catalogue on the connection the services themselves use.
   */
  async function privileges(table: string): Promise<string[]> {
    const rows = await db.$queryRaw<{ privilege: string }[]>`
      SELECT p.privilege
      FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
             AS p(privilege)
      WHERE has_table_privilege(
        current_user, format('public.%I', ${table}::text)::regclass, p.privilege)
      ORDER BY 1
    `;
    return rows.map((row) => row.privilege);
  }

  it("lets a money document be written and voided, never deleted", async () => {
    const documents = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'voidedAt'
      ORDER BY table_name
    `;
    expect(documents.length).toBeGreaterThanOrEqual(7);
    for (const { table_name } of documents) {
      expect(await privileges(table_name), table_name).toEqual(["INSERT", "SELECT", "UPDATE"]);
    }
  });

  it("only appends to the journal, the closings and the transfers", async () => {
    for (const table of ["ledger_entries", "period_closings", "contribution_transfers"]) {
      expect(await privileges(table), table).toEqual(["INSERT", "SELECT"]);
    }
  });

  it("lets the trail and the connections be appended to, and only their address and device changed", async () => {
    // UPDATE on the whole table would leave the trigger as the only thing
    // between the application and a rewritten trail.
    for (const table of ["audit_events", "connection_events"]) {
      expect(await privileges(table), table).toEqual(["INSERT", "SELECT"]);
      const columns = await db.$queryRaw<{ column_name: string }[]>`
        SELECT a.attname AS column_name
        FROM pg_attribute a
        WHERE a.attrelid = format('public.%I', ${table}::text)::regclass
          AND a.attnum > 0 AND NOT a.attisdropped
          AND has_column_privilege(current_user, a.attrelid, a.attnum, 'UPDATE')
        ORDER BY 1
      `;
      expect(
        columns.map((row) => row.column_name),
        table,
      ).toEqual(["ipAddress", "userAgent"]);
    }
  });

  it("only reads the locales, which the migrations write", async () => {
    expect(await privileges("locales")).toEqual(["SELECT"]);
  });

  it("holds no REFERENCES and no TRIGGER on any table", async () => {
    // Either would let the application reach around a guarantee: a foreign key
    // of its own making, or a trigger of its own on a table it does not own.
    const rows = await db.$queryRaw<{ table_name: string; privilege: string }[]>`
      SELECT c.relname AS table_name, p.privilege
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN unnest(ARRAY['REFERENCES', 'TRIGGER', 'TRUNCATE']) AS p(privilege)
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND has_table_privilege(current_user, c.oid, p.privilege)
      ORDER BY 1, 2
    `;
    expect(rows).toEqual([]);
  });
});

describe("no parent row is ever deleted", () => {
  // Every foreign key in this schema says RESTRICT, both ways. A CASCADE or a
  // SET NULL would describe something that cannot happen — the parents are
  // never deleted — and would hide the refusal three cascades deep instead of
  // failing on the first key.
  it("declares RESTRICT on every foreign key", async () => {
    const lenient = await db.$queryRaw<{ conname: string; actions: string }[]>`
      SELECT conname, confdeltype::text || confupdtype::text AS actions
      FROM pg_constraint
      WHERE contype = 'f' AND connamespace = 'public'::regnamespace
        AND (confdeltype <> 'r' OR confupdtype <> 'r')
      ORDER BY 1
    `;
    expect(lenient).toEqual([]);
  });

  it("refuses deleting an account takings and their journal lines name, on the first key", async () => {
    const manager = await createManager(`author-${crypto.randomUUID()}@test.local`);
    const motorcycle = await createMotorcycle();
    await writtenRevenue({ motorcycleId: motorcycle.id, createdById: manager.id });

    // PostgreSQL 18 names the action that refused: before it, a RESTRICT read
    // as any other violation of the key. Which of the two keys refuses is the
    // database's history, not the schema's: PostgreSQL tries them in the order
    // their constraints were created. Measured 2026-10-04, a database built by
    // the migrations tries the takings' key first, and one restored from
    // pg_dump the journal line's, since the dump recreates constraints by name.
    await expect(asOwner(`DELETE FROM users WHERE id = ${literal(manager.id)}`)).rejects.toThrow(
      /violates RESTRICT setting of foreign key constraint "(revenues|ledger_entries)_createdById_fkey"/,
    );
  });
});
