# Change the schema

Schema change: the one you were given.

Before editing, list `packages/database/prisma/migrations` (skip
`migration_lock.toml`) and look at `git status --short packages/database/prisma`.

Work in this order. Do not skip step 4 — it is the one that gets skipped.

1. **Edit `packages/database/prisma/schema.prisma`.** Money stays `Int` (minor
   units): the column's type is what makes a fractional amount impossible, since
   PostgreSQL would round one into an `integer` rather than refuse it. Instants
   stay `timestamptz`. Never `Float`, `Decimal` or `numeric` for an amount. A
   foreign key is `onDelete: Restrict, onUpdate: Restrict` — no parent row in
   this schema is ever deleted, and a `Cascade` would describe something that
   cannot happen.

2. **Generate the migration**: `pnpm db:migrate` (`prisma migrate dev`), which
   creates one folder with today's timestamp, named by what it does. Never an
   edit to a folder that is already in git: a database that has applied a
   migration will never apply it again. When branches add migrations in
   parallel, their folders are renamed at merge so that the order on disk is
   the order they apply in; do not depend on another branch's. The history starts
   at `20260927000000_baseline`, which holds the whole schema as it stood on
   2026-09-27; read its "Guarantees"
   half before writing SQL, because it is where every pattern below already
   appears.

   A value added to an enum is a folder of its own. PostgreSQL refuses a value
   until the transaction that added it has committed, and a migration is one
   transaction: a CHECK that names the value beside its `ALTER TYPE … ADD VALUE`
   stops `prisma migrate deploy` on every database that has not applied the
   folder yet — while the database it was written against, which took the two
   steps apart, goes on passing. What names the value goes in the next folder
   (`packages/database/prisma/domain-vocabulary.test.ts` refuses a mix), and a
   new history is proved on an empty database, not only on the one at hand.

3. **Add what Prisma cannot express** to the new `migration.sql`, in the
   baseline's order: CHECK constraints, partial and expression indexes, then
   functions, then triggers. Reuse what is there rather than writing a fourth
   way to say the same thing:

   - "this row never changes" → a trigger on `refuse_row_change('<sentence>')`.
   - "these facts are frozen, this free text is not" →
     `freeze_facts_except('voidedAt', 'voidedById', 'voidReason', 'updatedAt', …)`,
     the mutable columns as trigger arguments. Everything not named is frozen,
     so a column added later is frozen by default.
   - "this table is never emptied either" → `reject_append_only_truncate` on
     every table the application holds no DELETE grant for. The guarantee test
     derives that list from the grants, so a new table with no DELETE grant and
     no guard fails the suite.
   - "the timestamps are the database's" → `maintain_row_timestamps` (a table
     with `updatedAt`) or `freeze_created_at` (one without).

   A new function ends with `SET search_path = public, pg_temp` inline, and a
   `RAISE` that a caller matches by name carries
   `USING ERRCODE = …, CONSTRAINT = '<constraint>'`.

   Production holds real books, and a migration never rewrites a fact. A rule
   that rows already written could break makes the migration refuse to run over
   them, with a sentence naming the rule, and lists them with the read-only
   query that finds them in a comment at the top of the migration (the
   migrations after the baseline show the shape).

4. **Test the invariant, not the column.** A migration that adds a constraint is
   incomplete until a test proves the constraint refuses the thing it exists to
   refuse. `packages/services/tests/guarantees/` holds one file per topic —
   `append-only`, `ledger-shapes`, `fleet-shapes`, `records-shapes`,
   `grants-and-roles`, `timestamps-and-lineage`, `posting-once-and-together`,
   among others — each trying to break
   the rule directly, under the application's role (which usually holds no grant
   for it) and as the owner (who could drop the trigger but meets it first).
   When the rule applies to a family of tables, derive the list from the
   catalogue and loop: that is what caught the three tables a guard had never
   reached.

5. **Check that the three roles still hold.** `DATABASE_URL` owns nothing and
   `DATABASE_BACKUP_URL` writes nothing: if the change needs a grant, it belongs
   in provision, not in a service. A new table needs its entry in
   `TABLE_PRIVILEGES` (`packages/database/src/owner/app-role.ts`), or
   `pnpm db:deploy` and `pnpm check:table-privileges` both stop.

6. **No fleet's terms in SQL.** No time zone, currency, target or peg is ever
   written by a migration: the `operations` row comes from `OPERATION` in
   `@mtm/domain` through `upsertOperatingTerms`, the second step of the
   provisioning the migrate image runs after every deploy.

7. **Prove the folder and the schema agree.** Against a database the migrations
   were just applied to, from `packages/database`:

   ```bash
   pnpm exec prisma migrate diff --from-config-datasource \
     --to-schema=prisma/schema.prisma --exit-code
   ```

   It must answer "No difference detected". Prisma 7 dropped `--from-url` and
   `--to-schema-datamodel`; given an unknown flag the command prints its help
   and exits 1, which reads like a failed diff and is not one.

8. `pnpm check`.

Then report what the migration adds, what refuses what, and which test proves it.
