/**
 * Credentials a running application or worker has no business holding.
 *
 * Compose hands the app and the worker the whole `.env` (`env_file`), and the
 * same file carries what only other services need: the schema owner's
 * password, the backup role's, the off-site remote's. Each one reaching a
 * process that serves requests is one more way for a bug there to become the
 * owner — who can switch off the triggers that keep the ledger append-only.
 * `docker-compose.yml` blanks them; this refuses to start if that ever stops
 * being true, so the mistake is a container that will not boot rather than a
 * credential nobody noticed.
 *
 * Enforced where `MTM_REFUSE_FOREIGN_SECRETS=1`, which the `runner` and
 * `worker` images set. A developer's `.env` legitimately holds the owner's URL
 * for fixtures, and the end-to-end server inherits it.
 */

/** Exact names, each the credential of another service. */
export const FOREIGN_SECRETS: readonly string[] = [
  // Migrate only.
  "DATABASE_ADMIN_URL",
  // The backup role's connection string, provisioned by migrate.
  "DATABASE_BACKUP_URL",
  "POSTGRES_PASSWORD",
  // Written into DATABASE_URL by compose; the variable itself is not needed.
  "POSTGRES_APP_PASSWORD",
  // Backup only.
  "POSTGRES_BACKUP_PASSWORD",
  "AGE_IDENTITY_FILE",
  "BACKUP_REMOTE",
  "BACKUP_HEALTHCHECK_URL",
  // A second object-store principal for the nightly read. The app signs with
  // the root key; these must not ride along in a process that serves requests.
  "STORAGE_BACKUP_ACCESS_KEY",
  "STORAGE_BACKUP_SECRET_KEY",
];

/** Prefixes of a family of credentials: rclone's remotes, defined in `backup.env`. */
export const FOREIGN_SECRET_PREFIXES: readonly string[] = ["RCLONE_CONFIG_"];

/** Names of the foreign credentials set to something other than empty. */
export function foreignSecretsIn(
  environment: Readonly<Record<string, string | undefined>>,
): string[] {
  return Object.keys(environment)
    .filter(
      (name) =>
        FOREIGN_SECRETS.includes(name) ||
        FOREIGN_SECRET_PREFIXES.some((prefix) => name.startsWith(prefix)),
    )
    .filter((name) => (environment[name] ?? "") !== "")
    .sort((a, b) => a.localeCompare(b));
}

export class ForeignSecretsPresent extends Error {
  readonly names: readonly string[];
  constructor(names: readonly string[]) {
    super(
      `This process holds credentials that belong to other services: ${names.join(", ")}. ` +
        "Blank them in its `environment:` (docker-compose.yml), or move them to backup.env.",
    );
    this.name = "ForeignSecretsPresent";
    this.names = names;
  }
}

/**
 * Throws when enforcement is on and a foreign credential is present.
 *
 * The error names the variables, never their values.
 */
export function refuseForeignSecrets(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (environment.MTM_REFUSE_FOREIGN_SECRETS !== "1") return;
  const present = foreignSecretsIn(environment);
  if (present.length > 0) throw new ForeignSecretsPresent(present);
}
