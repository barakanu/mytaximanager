import { Client } from "pg";
import {
  databaseName,
  isFixtureDisposable,
  redact,
  withDatabaseName,
} from "../../../../scripts/test-database-url";

/**
 * Clone a migrated disposable database once per worker.
 *
 * `CREATE DATABASE … TEMPLATE` copies what is inside the database — schema,
 * table grants, seed rows — without running migrations again. The template
 * must have no other sessions; this terminates them, then drops each worker
 * database and recreates it from the template so a second run cannot see the
 * first run's leftover rows.
 *
 * What is said about the database rather than in it is not copied, so the
 * template's own access list is written again on each clone
 * (`copyDatabasePrivileges`).
 *
 * Owner only: the application role has no CREATEDB.
 */

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function terminateBackends(client: Client, name: string): Promise<void> {
  await client.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
    [name],
  );
}

/** Every privilege a database's access list can hold, as `aclexplode` names them. */
const DATABASE_PRIVILEGES: ReadonlySet<string> = new Set(["CREATE", "CONNECT", "TEMPORARY"]);

/**
 * Gives a clone the database-level privileges of its template.
 *
 * A new database starts on the default access list, where PUBLIC — and so the
 * application role — may connect and create temporary tables. Provisioning
 * revoked exactly that on the template (`app-role.ts`), and the suites run
 * under the role production runs under, not a wider one: without this the
 * clone answers `TEMP` where the template refuses it.
 *
 * A template still on the default list is left as it is, and so is its clone.
 */
async function copyDatabasePrivileges(
  client: Client,
  templateName: string,
  name: string,
): Promise<void> {
  const { rows } = await client.query<{
    toPublic: boolean | null;
    grantee: string | null;
    privilege: string | null;
  }>(
    `SELECT acl.grantee = 0 AS "toPublic",
            pg_get_userbyid(acl.grantee) AS grantee,
            acl.privilege_type AS privilege
       FROM pg_database AS d
       LEFT JOIN LATERAL aclexplode(d.datacl) AS acl ON true
      WHERE d.datname = $1 AND d.datacl IS NOT NULL`,
    [templateName],
  );
  if (rows.length === 0) return;

  await client.query(`REVOKE ALL ON DATABASE ${quoteIdent(name)} FROM PUBLIC`);
  for (const { toPublic, grantee, privilege } of rows) {
    // An access list emptied outright answers one row of nulls: nothing to grant.
    if (privilege === null || grantee === null) continue;
    if (!DATABASE_PRIVILEGES.has(privilege)) {
      throw new Error(`Cannot copy the privilege ${privilege} of ${templateName} onto ${name}.`);
    }
    await client.query(
      `GRANT ${privilege} ON DATABASE ${quoteIdent(name)} TO ${toPublic ? "PUBLIC" : quoteIdent(grantee)}`,
    );
  }
}

/**
 * Recreate each `targetUrl` as a copy of `templateUrl` on the same server.
 *
 * Each target is dropped first, so its name is the permission here as it is
 * for the truncate script: a name that does not mark the database disposable
 * is refused before anything is touched, whatever the caller meant.
 */
export async function cloneDisposableDatabases(options: {
  ownerUrl: string;
  templateUrl: string;
  targetUrls: readonly string[];
}): Promise<void> {
  const templateName = databaseName(options.templateUrl);
  if (templateName === null) {
    throw new Error(`Cannot clone ${redact(options.templateUrl)}: it names no database.`);
  }

  const targets = options.targetUrls.map((url) => {
    const name = databaseName(url);
    if (name === null) {
      throw new Error(`Cannot clone onto ${redact(url)}: it names no database.`);
    }
    if (!isFixtureDisposable(url)) {
      throw new Error(
        `Refusing to drop ${redact(url)} for a clone: its name does not mark it disposable.`,
      );
    }
    if (name === templateName) {
      throw new Error(
        `Refusing to clone ${templateName} onto itself. Point workers at distinct names.`,
      );
    }
    return name;
  });

  const client = new Client({
    connectionString: withDatabaseName(options.ownerUrl, "postgres"),
  });
  client.on("error", () => undefined);
  await client.connect();
  try {
    await terminateBackends(client, templateName);
    for (const name of targets) {
      await terminateBackends(client, name);
      await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)}`);
      await client.query(
        `CREATE DATABASE ${quoteIdent(name)} TEMPLATE ${quoteIdent(templateName)}`,
      );
      await copyDatabasePrivileges(client, templateName, name);
    }
  } finally {
    await client.end();
  }
}
