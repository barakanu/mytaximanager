import { expect } from "vitest";
import { prisma } from "@mtm/database";

/**
 * The guarantees as the database lists them, for tests that prove one.
 *
 * A refusal asserted only as "it threw" passes just as well when the rule it
 * is about has been dropped and another one happens to refuse the same row —
 * the posting check at commit, the shape of a ledger line. So a test names the
 * constraint it proves, and the name is first read back from the catalogue:
 * a rule renamed or dropped fails there, by name, rather than leaving a test
 * that proves something else.
 */

/**
 * The constraint (a CHECK, a foreign key, an EXCLUDE, a unique index) or the
 * trigger called `name`, as a pattern its refusal must match. Fails when the
 * schema holds no such thing.
 */
export async function refusedBy(name: string): Promise<RegExp> {
  const [found] = await prisma.$queryRaw<{ kinds: string[] }[]>`
    SELECT array_remove(ARRAY[
      (SELECT 'constraint' FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = 'public' AND c.conname = ${name} LIMIT 1),
      (SELECT 'index' FROM pg_indexes WHERE schemaname = 'public' AND indexname = ${name} LIMIT 1),
      (SELECT 'trigger' FROM pg_trigger t
         JOIN pg_class r ON r.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = r.relnamespace
        WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgname = ${name} LIMIT 1)
    ], NULL) AS kinds
  `;
  expect(found?.kinds, `${name} is in the catalogue`).not.toEqual([]);
  return new RegExp(name);
}

/**
 * Proves `pending` is refused by the rule called `name`.
 *
 * `expect(pending).rejects.toThrow(await refusedBy(name))` reads the
 * catalogue while `pending` is already running, and a refusal that lands in
 * that moment has no handler yet: Vitest reports an unhandled rejection the
 * run then fails on. Here the refusal is taken first, the catalogue read after.
 */
export async function expectRefusedBy(
  pending: Promise<unknown>,
  name: string,
  /** What is being refused, said when it is not. */
  message?: string,
): Promise<void> {
  const outcome = pending.then(
    () => ({ refused: false as const }),
    (error: unknown) => ({ refused: true as const, error }),
  );
  const pattern = await refusedBy(name);
  const settled = await outcome;
  expect(settled.refused, message ?? `${name} refuses it`).toBe(true);
  if (settled.refused) {
    expect(() => {
      throw settled.error;
    }).toThrow(pattern);
  }
}

/** One trigger as `pg_trigger` holds it. */
export interface CataloguedTrigger {
  readonly table: string;
  readonly name: string;
  readonly function: string;
  /** Its arguments, as `CREATE TRIGGER` passed them. */
  readonly args: readonly string[];
  /** Fires on every session (`O`), not disabled. */
  readonly enabled: boolean;
  /** A constraint trigger held to the end of the transaction. */
  readonly deferred: boolean;
}

/** The user triggers on `tables`, by table then name. */
export async function triggersOn(tables: readonly string[]): Promise<CataloguedTrigger[]> {
  const rows = await prisma.$queryRaw<
    {
      table: string;
      name: string;
      function: string;
      args: string;
      enabled: string;
      deferred: boolean;
    }[]
  >`
    SELECT r.relname AS "table", t.tgname AS name, p.proname AS "function",
           encode(t.tgargs, 'escape') AS args, t.tgenabled::text AS enabled,
           t.tgdeferrable AND t.tginitdeferred AS deferred
      FROM pg_trigger t
      JOIN pg_class r ON r.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE n.nspname = 'public' AND NOT t.tgisinternal AND r.relname = ANY(${tables})
     ORDER BY 1, 2
  `;
  return rows.map((row) => ({
    table: row.table,
    name: row.name,
    function: row.function,
    // `tgargs` ends every argument with a NUL, which `encode` spells `\000`.
    args: row.args.split("\\000").filter((arg) => arg !== ""),
    enabled: row.enabled === "O",
    deferred: row.deferred,
  }));
}
