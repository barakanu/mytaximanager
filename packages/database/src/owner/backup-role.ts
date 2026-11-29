import { Client } from "pg";
import { parseRoleUrl } from "./role-url";

/**
 * The role the backup service dumps the database as.
 *
 * Its grant is `pg_read_all_data`, which includes `users.passwordHash`,
 * `sessions.tokenHash` and the other digests: a dump that could not read them
 * would restore a database nobody can sign in to. Do not narrow it to a view.
 *
 * It bypasses row-level security. A dump is every fleet's books, and `pg_dump`
 * refuses a table whose policies would filter what it reads ("query would be
 * affected by row-level security policy") rather than write a partial dump:
 * without the attribute no backup succeeds once a table has a policy.
 * Bypassing a policy grants no privilege, so the role still writes nothing.
 *
 * `pg_dump` needs to read every row and nothing else. It used to run as the
 * bootstrap superuser, so the one container that also holds the off-site
 * credentials held the power to rewrite the ledger too. This role reads — the
 * built-in `pg_read_all_data` — and its sessions start read-only; it owns
 * nothing, and it cannot write a row, truncate a table or disable a trigger.
 *
 * Owner-side, like the application role's provisioning: run by the migrate
 * image after every deploy (the last step of `scripts/provision.ts`), and by the
 * integration suite against a role of its own.
 */

export class BackupRoleRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupRoleRefused";
  }
}

export interface BackupRoleVerdict {
  readonly role: string;
  readonly database: string;
}

/**
 * Creates or updates the backup role, then proves it can read and cannot write.
 *
 * `otherRoles` are roles it must not be (the application's): one role for two
 * purposes would hand the dump's credentials the application's writes.
 */
export async function provisionBackupRole(
  adminConnectionString: string,
  backupConnectionString: string,
  otherRoles: readonly string[] = [],
): Promise<BackupRoleVerdict> {
  const admin = parseRoleUrl("DATABASE_ADMIN_URL", adminConnectionString);
  const backup = parseRoleUrl("DATABASE_BACKUP_URL", backupConnectionString);

  if (backup.user === admin.user || otherRoles.includes(backup.user)) {
    throw new BackupRoleRefused(
      `DATABASE_BACKUP_URL connects as "${backup.user}", which already has another purpose. ` +
        "The backup role must be a role of its own.",
    );
  }
  if (backup.database !== admin.database) {
    throw new BackupRoleRefused(
      `DATABASE_BACKUP_URL points at "${backup.database}" but DATABASE_ADMIN_URL at ` +
        `"${admin.database}".`,
    );
  }
  if (!backup.password) {
    throw new BackupRoleRefused("DATABASE_BACKUP_URL carries no password for the backup role.");
  }

  const client = new Client({ connectionString: adminConnectionString });
  await client.connect();

  // Identifiers and literals quoted server-side, as in the app role's provision:
  // DDL takes no bind parameters, and a password may hold any punctuation.
  const run = async (template: string, ...values: string[]): Promise<void> => {
    const placeholders = values.map((_, index) => `, $${index + 2}::text`).join("");
    const { rows } = await client.query<{ statement: string }>(
      `SELECT format($1::text${placeholders}) AS statement`,
      [template, ...values],
    );
    await client.query(rows[0]!.statement);
  };

  try {
    const { rows: existing } = await client.query<{ present: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS present",
      [backup.user],
    );
    await run(
      existing[0]?.present
        ? "ALTER ROLE %I WITH LOGIN PASSWORD %L"
        : "CREATE ROLE %I WITH LOGIN PASSWORD %L",
      backup.user,
      backup.password,
    );
    await run(
      "ALTER ROLE %I WITH NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS NOREPLICATION INHERIT",
      backup.user,
    );
    await run("GRANT CONNECT ON DATABASE %I TO %I", backup.database, backup.user);
    await run("GRANT pg_read_all_data TO %I", backup.user);
    // Belt and braces: even a grant added by mistake later meets a read-only session.
    await run(
      "ALTER ROLE %I IN DATABASE %I SET default_transaction_read_only = on",
      backup.user,
      backup.database,
    );

    const { rows } = await client.query<{
      is_superuser: boolean;
      bypasses_policies: boolean;
      can_read_ledger: boolean;
      can_write_ledger: boolean;
      can_truncate_ledger: boolean;
      can_create_schema: boolean;
      owns_anything: boolean;
    }>(
      `SELECT
         (SELECT rolsuper FROM pg_roles WHERE rolname = $1)       AS is_superuser,
         (SELECT rolbypassrls FROM pg_roles WHERE rolname = $1)   AS bypasses_policies,
         has_table_privilege($1, 'ledger_entries', 'SELECT')      AS can_read_ledger,
         has_table_privilege($1, 'ledger_entries', 'INSERT')
           OR has_table_privilege($1, 'ledger_entries', 'UPDATE')
           OR has_table_privilege($1, 'ledger_entries', 'DELETE') AS can_write_ledger,
         has_table_privilege($1, 'ledger_entries', 'TRUNCATE')    AS can_truncate_ledger,
         has_schema_privilege($1, 'public', 'CREATE')             AS can_create_schema,
         EXISTS (SELECT 1 FROM pg_tables WHERE tableowner = $1)   AS owns_anything`,
      [backup.user],
    );
    const verdict = rows[0]!;
    const failures = [
      verdict.is_superuser && "it is a superuser",
      !verdict.bypasses_policies && "row-level security would hide other fleets' rows from it",
      !verdict.can_read_ledger && "it cannot read the ledger",
      verdict.can_write_ledger && "it may write to the ledger",
      verdict.can_truncate_ledger && "it may truncate the ledger",
      verdict.can_create_schema && "it may create objects in the public schema",
      verdict.owns_anything && "it owns tables",
    ].filter((failure): failure is string => typeof failure === "string");
    if (failures.length > 0) {
      throw new BackupRoleRefused(
        `Role "${backup.user}" is not usable as the backup role: ${failures.join("; ")}.`,
      );
    }
    return { role: backup.user, database: backup.database };
  } finally {
    await client.end();
  }
}

/**
 * Runs `statement` as the backup role inside a transaction that asked to write.
 * The suite uses this to prove the role still cannot write; spoken through
 * `pg` so `SET TRANSACTION READ WRITE` is the first statement of that
 * transaction (a pooled Prisma checkout that stamps session GUCs would not be).
 */
export async function attemptBackupWrite(
  backupConnectionString: string,
  statement: string,
): Promise<void> {
  const client = new Client({ connectionString: backupConnectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET TRANSACTION READ WRITE");
    await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
