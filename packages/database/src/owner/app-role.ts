/**
 * Gives the application a role that cannot rewrite the database.
 *
 * Every guarantee in this schema — the append-only ledger, the money-fact
 * triggers, the CHECK constraints, the refusal to TRUNCATE — is enforced by
 * objects a table's *owner* may switch off with one statement. While the
 * application connected as the owner (worse, as the bootstrap superuser),
 * those guarantees held against accident and against nothing else: one SQL
 * injection reaching `ALTER TABLE ledger_entries DISABLE TRIGGER ALL` and the
 * books become editable.
 *
 * So there are two roles. The owner in `DATABASE_ADMIN_URL` owns the schema
 * and runs migrations. The role named in `DATABASE_URL` may only read and
 * write rows: no DDL, no TRUNCATE, no ownership, and therefore no way to
 * disable a trigger or drop a constraint.
 *
 * Idempotent, and run after every `prisma migrate deploy` — the first step of
 * `scripts/provision.ts` — so a table added by a migration arrives with the
 * grants declared for it below, and a table nobody declared stops the
 * deployment instead of arriving with everything.
 *
 * Grants, and nothing else: the schema has no sequence to grant on, and
 * `pg_stat_statements` is a property of the server rather than of this role —
 * an operator creates it once (`CREATE EXTENSION pg_stat_statements` with
 * `shared_preload_libraries` set), and no deploy depends on it.
 */
import { Client } from "pg";
import { parseRoleUrl, type RoleTarget } from "./role-url";

type Privilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

const APPEND_ONLY = ["SELECT", "INSERT"] as const;
/** Written, then corrected in place — a void, a detail filled in — and never deleted. */
const UPDATED_IN_PLACE = ["SELECT", "INSERT", "UPDATE"] as const;
/** Rows that expire, are consumed or are replaced wholesale. */
const EPHEMERAL = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
const CONSUMED = ["SELECT", "INSERT", "DELETE"] as const;
/** Read, never written: what the migrations install. */
const READ_ONLY = ["SELECT"] as const;
/** Read and corrected in place, never inserted or deleted by the application. */
const TUNED = ["SELECT", "UPDATE"] as const;

/**
 * What the application may do to each table, and nothing more.
 *
 * A trigger refuses an UPDATE of a ledger line, but only while it is there; a
 * grant that was never given refuses it even then. So each table gets the
 * privileges the services use on it: the journal and the closings can be read
 * and appended to and nothing else, money documents are never deleted, and
 * the migrations table is none of the application's business. TRUNCATE,
 * REFERENCES and TRIGGER are given to no table.
 *
 * A table missing from this list stops provisioning with its name. A migration
 * that adds a table decides here, on purpose, what the application may do with
 * it — rather than inheriting everything by default.
 */
const TABLE_PRIVILEGES: Readonly<Record<string, readonly Privilege[]>> = {
  fleets: UPDATED_IN_PLACE,
  memberships: UPDATED_IN_PLACE,
  // Declared by a manager, decided by an operator, never deleted.
  subscription_payments: UPDATED_IN_PLACE,
  invitations: UPDATED_IN_PLACE,
  // Written by the schema owner's tool alone.
  platform_operators: READ_ONLY,
  // One row. An operator turns the flag; the trigger refuses anyone else.
  platform_settings: TUNED,
  ledger_entries: APPEND_ONLY,
  // Appended to; erasure clears two columns, granted in COLUMN_PRIVILEGES.
  audit_events: APPEND_ONLY,
  period_closings: APPEND_ONLY,
  contribution_transfers: APPEND_ONLY,
  connection_events: APPEND_ONLY,

  revenues: UPDATED_IN_PLACE,
  expenses: UPDATED_IN_PLACE,
  contributions: UPDATED_IN_PLACE,
  repayments: UPDATED_IN_PLACE,
  debts: UPDATED_IN_PLACE,
  motorcycle_sales: UPDATED_IN_PLACE,
  payouts: UPDATED_IN_PLACE,
  cash_counts: UPDATED_IN_PLACE,
  motorcycles: UPDATED_IN_PLACE,
  motorcycle_papers: UPDATED_IN_PLACE,
  driver_papers: UPDATED_IN_PLACE,
  drivers: UPDATED_IN_PLACE,
  assignments: UPDATED_IN_PLACE,
  log_entries: UPDATED_IN_PLACE,
  users: UPDATED_IN_PLACE,
  operations: UPDATED_IN_PLACE,
  fleet_settings: UPDATED_IN_PLACE,
  scheduler_runs: UPDATED_IN_PLACE,
  platform_job_runs: UPDATED_IN_PLACE,
  tasks: UPDATED_IN_PLACE,
  motorcycle_stand_downs: UPDATED_IN_PLACE,
  motorcycle_terms: UPDATED_IN_PLACE,
  driver_suspensions: UPDATED_IN_PLACE,
  working_weeks: UPDATED_IN_PLACE,

  attachments: CONSUMED,
  upload_tickets: CONSUMED,
  notification_deliveries: CONSUMED,

  sessions: EPHEMERAL,
  trusted_devices: EPHEMERAL,
  push_subscriptions: EPHEMERAL,
  sign_in_attempts: EPHEMERAL,
  pending_object_deletions: EPHEMERAL,
  webauthn_credentials: EPHEMERAL,
  webauthn_challenges: CONSUMED,
  totp_credentials: EPHEMERAL,
  password_resets: CONSUMED,
  email_verifications: CONSUMED,
  account_notices: UPDATED_IN_PLACE,
  product_feedback: APPEND_ONLY,
  mfa_pending: CONSUMED,
  locales: READ_ONLY,

  _prisma_migrations: [],
};

/** Columns UPDATE may name on append-only tables (erasure clears contact fields). */
const COLUMN_PRIVILEGES: Readonly<Record<string, { readonly UPDATE: readonly string[] }>> = {
  audit_events: { UPDATE: ["ipAddress", "userAgent"] },
  connection_events: { UPDATE: ["ipAddress", "userAgent"] },
};

const ALL_PRIVILEGES = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
];

export interface AppRoleVerdict {
  readonly role: string;
  readonly owner: string;
  readonly database: string;
}

/**
 * Creates or updates the application role, grants it what `TABLE_PRIVILEGES`
 * declares and nothing else, then proves it holds exactly that.
 */
export async function provisionAppRole(
  adminConnectionString: string,
  appConnectionString: string,
): Promise<AppRoleVerdict> {
  const app = parseRoleUrl("DATABASE_URL", appConnectionString);
  const admin = parseRoleUrl("DATABASE_ADMIN_URL", adminConnectionString);

  if (app.user === admin.user) {
    throw new Error(
      `DATABASE_URL and DATABASE_ADMIN_URL both connect as "${app.user}". ` +
        "The application must not own the tables it writes to, or it can disable " +
        "the triggers that keep the ledger append-only. Point DATABASE_URL at a " +
        "separate role — see .env.example.",
    );
  }
  if (app.database !== admin.database) {
    throw new Error(
      `DATABASE_URL points at "${app.database}" but DATABASE_ADMIN_URL at ` +
        `"${admin.database}". Grants would land on the wrong database.`,
    );
  }
  if (!app.password) {
    throw new Error("DATABASE_URL carries no password for the application role.");
  }

  const client = new Client({ connectionString: adminConnectionString });
  await client.connect();

  /**
   * Runs one statement, with identifiers and literals quoted by PostgreSQL.
   *
   * A DO block takes no bind parameters, and role names and passwords cannot be
   * bound into DDL anyway. `format()` with %I and %L does the quoting server-side
   * — one round trip to build the statement, one to run it — so no amount of
   * punctuation in a password can end the string early.
   */
  const run = async (template: string, ...values: string[]): Promise<void> => {
    // `format` is variadic "any", so every argument needs a cast or PostgreSQL
    // cannot infer the parameter types.
    const placeholders = values.map((_, index) => `$${index + 2}::text`).join(", ");
    const { rows } = await client.query<{ statement: string }>(
      `SELECT format($1::text${placeholders ? `, ${placeholders}` : ""}) AS statement`,
      [template, ...values],
    );
    const statement = rows[0]?.statement;
    if (!statement) throw new Error(`PostgreSQL returned no statement for: ${template}`);
    await client.query(statement);
  };

  try {
    const { rows: existing } = await client.query<{ present: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS present",
      [app.user],
    );

    if (existing[0]?.present) {
      await run("ALTER ROLE %I WITH LOGIN PASSWORD %L", app.user, app.password);
    } else {
      await run("CREATE ROLE %I WITH LOGIN PASSWORD %L", app.user, app.password);
    }
    // Whatever the role was before, it is none of these now.
    await run(
      "ALTER ROLE %I WITH NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION",
      app.user,
    );

    // Every table is accounted for before anything is revoked, so a table this
    // script has not heard of stops it with the grants still as they were.
    const { rows: tables } = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const unlisted = tables
      .map((row) => row.tablename)
      .filter((table) => !Object.hasOwn(TABLE_PRIVILEGES, table));
    if (unlisted.length > 0) {
      throw new Error(
        `No privileges are declared for ${unlisted.join(", ")}. Add each table to ` +
          "TABLE_PRIVILEGES in packages/database/src/owner/app-role.ts with what the " +
          "application does to it, and nothing more.",
      );
    }

    // Only this role may reach the database, only to connect, and only to work
    // with rows. TEMP, CREATE, TRUNCATE, REFERENCES and TRIGGER are all
    // deliberately absent: each is a way around a guarantee the schema declares.
    // Revoked and granted in one transaction, so the application never runs in
    // between with no grant at all.
    await client.query("BEGIN");
    try {
      await run("REVOKE ALL ON DATABASE %I FROM PUBLIC", app.database);
      await run("REVOKE ALL ON DATABASE %I FROM %I", app.database, app.user);
      await run("GRANT CONNECT ON DATABASE %I TO %I", app.database, app.user);
      await run("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
      await run("GRANT USAGE ON SCHEMA public TO %I", app.user);

      await run("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I", app.user);
      for (const { tablename } of tables) {
        const privileges = TABLE_PRIVILEGES[tablename] ?? [];
        if (privileges.length === 0) continue;
        await run(`GRANT ${privileges.join(", ")} ON TABLE %I TO %I`, tablename, app.user);
      }
      // Revoking a table's privileges revoked its columns' with them.
      for (const [tablename, { UPDATE: columns }] of Object.entries(COLUMN_PRIVILEGES)) {
        const list = columns.map((_, index) => `%${index + 2}$I`).join(", ");
        await run(
          `GRANT UPDATE (${list}) ON TABLE %1$I TO %${columns.length + 2}$I`,
          tablename,
          ...columns,
          app.user,
        );
      }
      // Earlier releases granted every privilege on every future table by
      // default. A table now arrives with none, and this script says what it gets.
      await run(
        "ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM %I",
        admin.user,
        app.user,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    await verifyAppRole(client, app, admin, tables);

    return { role: app.user, owner: admin.user, database: app.database };
  } finally {
    await client.end();
  }
}

/**
 * Proves what the grants above claim, or stops the deployment.
 *
 * A script that hands out privileges is only worth running if it can show
 * afterwards that the role holds exactly those and no others: a grant left
 * over from an earlier release, or given by hand, is as much a failure as one
 * missing.
 */
async function verifyAppRole(
  client: Client,
  app: RoleTarget,
  admin: RoleTarget,
  tables: readonly { tablename: string }[],
): Promise<void> {
  const { rows } = await client.query<{
    is_superuser: boolean;
    can_create_schema: boolean;
    can_truncate_ledger: boolean;
    can_read_ledger: boolean;
    can_write_ledger: boolean;
  }>(
    `SELECT
       (SELECT rolsuper FROM pg_roles WHERE rolname = $1)    AS is_superuser,
       has_schema_privilege($1, 'public', 'CREATE')          AS can_create_schema,
       has_table_privilege($1, 'ledger_entries', 'TRUNCATE') AS can_truncate_ledger,
       has_table_privilege($1, 'ledger_entries', 'SELECT')   AS can_read_ledger,
       has_table_privilege($1, 'ledger_entries', 'INSERT')   AS can_write_ledger`,
    [app.user],
  );
  const verdict = rows[0];
  if (!verdict) throw new Error(`Role "${app.user}" does not exist after provisioning.`);
  const { rows: standing } = await client.query<{
    can_use_temp: boolean;
    member_of_owner: boolean;
    owned: string;
  }>(
    `SELECT
       has_database_privilege($1, current_database(), 'TEMP') AS can_use_temp,
       pg_has_role($1, $2, 'MEMBER')                          AS member_of_owner,
       (SELECT count(*) FROM pg_class     WHERE relowner = r.oid)
         + (SELECT count(*) FROM pg_proc      WHERE proowner = r.oid)
         + (SELECT count(*) FROM pg_namespace WHERE nspowner = r.oid)
         + (SELECT count(*) FROM pg_type      WHERE typowner = r.oid)
         + (SELECT count(*) FROM pg_database  WHERE datdba   = r.oid) AS owned
     FROM pg_roles r WHERE r.rolname = $1`,
    [app.user, admin.user],
  );

  // Each table holds exactly what it was given: a grant left over from an
  // earlier release, or given by hand, is as much a failure as one missing.
  const { rows: held } = await client.query<{ tablename: string; privilege: string }>(
    // By oid: a name built for every catalogue row can be resolved before the
    // schema filter, and fail on a table that is not in public.
    `SELECT t.relname AS tablename, p.privilege
       FROM pg_class t
       JOIN pg_namespace n ON n.oid = t.relnamespace
       CROSS JOIN unnest($2::text[]) AS p(privilege)
      WHERE n.nspname = 'public' AND t.relkind IN ('r', 'p')
        AND has_table_privilege($1, t.oid, p.privilege)`,
    [app.user, ALL_PRIVILEGES],
  );
  const heldByTable = new Map<string, Set<string>>();
  for (const { tablename, privilege } of held) {
    const set = heldByTable.get(tablename) ?? new Set<string>();
    set.add(privilege);
    heldByTable.set(tablename, set);
  }
  const misgranted = tables
    .map(({ tablename }) => {
      const expected = [...(TABLE_PRIVILEGES[tablename] ?? [])]
        .sort((a, b) => a.localeCompare(b))
        .join(", ");
      const actual = [...(heldByTable.get(tablename) ?? [])]
        .sort((a, b) => a.localeCompare(b))
        .join(", ");
      return expected === actual ? null : `${tablename} holds [${actual}], not [${expected}]`;
    })
    .filter((line): line is string => line !== null);

  // Columns the same way: only the ones COLUMN_PRIVILEGES names, and only for
  // what it names, held by this role or by everyone.
  const { rows: heldColumns } = await client.query<{ grant: string }>(
    `SELECT format('%s.%s %s', c.relname, a.attname, p.privilege_type) AS grant
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN LATERAL aclexplode(a.attacl) AS p
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND a.attnum > 0 AND NOT a.attisdropped
        AND p.grantee IN ((SELECT oid FROM pg_roles WHERE rolname = $1), 0)`,
    [app.user],
  );
  const expectedColumns = Object.entries(COLUMN_PRIVILEGES)
    .flatMap(([table, { UPDATE: columns }]) => columns.map((column) => `${table}.${column} UPDATE`))
    .sort((a, b) => a.localeCompare(b))
    .join(", ");
  const actualColumns = heldColumns
    .map((row) => row.grant)
    .sort((a, b) => a.localeCompare(b))
    .join(", ");
  const misgrantedColumns =
    expectedColumns === actualColumns
      ? null
      : `its columns hold [${actualColumns}], not [${expectedColumns}]`;

  const facts = standing[0];
  const failures = [
    verdict.is_superuser && "it is a superuser",
    verdict.can_create_schema && "it may create objects in the public schema",
    verdict.can_truncate_ledger && "it may truncate the ledger",
    !verdict.can_read_ledger && "it cannot read the ledger",
    !verdict.can_write_ledger && "it cannot write to the ledger",
    facts?.can_use_temp && "it may create temporary tables",
    facts?.member_of_owner && `it is a member of the owner "${admin.user}"`,
    facts && Number(facts.owned) > 0 && `it owns ${facts.owned} object(s)`,
    ...misgranted,
    misgrantedColumns,
  ].filter((failure): failure is string => typeof failure === "string");

  if (failures.length > 0) {
    throw new Error(
      `Role "${app.user}" is not usable as the application role: ${failures.join("; ")}.`,
    );
  }
}
