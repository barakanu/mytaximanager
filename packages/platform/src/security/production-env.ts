/**
 * What a production deployment's environment must hold — and must not.
 *
 * Compose already refuses to start without several of these (`:?set …`). This
 * is the check that runs *before* `docker compose up`: on the host's `.env`,
 * so a missing age key or a password left at the local default is a message
 * naming the variable, not a container that exits mid-boot.
 *
 * Values are never logged. Findings name variables and reasons only.
 *
 * Its own entry point (`@mtm/platform/security/production-env`), outside the package's
 * barrel, and read by path as well: the operator's own readiness check loads
 * this file under Node's type stripping. So it imports nothing and uses only erasable syntax — a relative import
 * without its extension would not resolve there. What a running process
 * refuses is `insecure-production.ts`.
 */

/** Passwords and keys that ship in `.env.example` for local compose only. */
const LOCAL_ONLY_VALUES: ReadonlySet<string> = new Set([
  "changeme-local-only",
  "mtm-local-only",
  "mtm-app-local-only",
  "mtm",
]);

/**
 * Variables production compose requires on the host `.env`.
 *
 * `DATABASE_URL` is rewritten inside the stack from `POSTGRES_APP_PASSWORD`;
 * the host file may still carry a local one for `pnpm` scripts, so it is not
 * listed here. Same for `DATABASE_ADMIN_URL`.
 *
 * `EDGE_NETWORK` is the Docker network of the host's Traefik edge: the stack
 * publishes no port, so without it there is no way in. `EDGE_ENTRYPOINT` and
 * `EDGE_CERT_RESOLVER` have defaults, and an empty resolver is a legitimate value.
 *
 * @public — read by the operator's bootstrap tools against the
 * production compose contract.
 */
export const PRODUCTION_REQUIRED: readonly string[] = [
  "APP_URL",
  "APP_DOMAIN",
  "FILES_DOMAIN",
  "EDGE_NETWORK",
  "POSTGRES_PASSWORD",
  "POSTGRES_APP_PASSWORD",
  "POSTGRES_BACKUP_PASSWORD",
  "AGE_PUBLIC_KEY",
  "STORAGE_BUCKET",
  "STORAGE_ACCESS_KEY",
  "STORAGE_SECRET_KEY",
  "STORAGE_PUBLIC_URL",
  // RFC 9116 Contact. Empty, security.txt advertises a placeholder mailbox.
  "MTM_SECURITY_CONTACT",
];

/**
 * Optional but strongly advised: a silent failure is worse than a missing one.
 *
 * `ACME_EMAIL` is not here any more. Certificates are the edge's, and so is the
 * address Let's Encrypt warns: it lives in the edge's own environment, where it
 * is required, and this check never reads that.
 */
const PRODUCTION_RECOMMENDED: readonly string[] = [
  "WORKER_HEALTHCHECK_URL",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "SMTP_HOST",
];

/** Off-site backup variables — live in `backup.env`, never in the app's `.env`. */
const BACKUP_RECOMMENDED: readonly string[] = ["BACKUP_REMOTE", "BACKUP_HEALTHCHECK_URL"];

export type ProductionFinding = {
  readonly level: "error" | "warning";
  readonly name: string;
  readonly reason: string;
};

export type ProductionAssessment = {
  readonly errors: readonly ProductionFinding[];
  readonly warnings: readonly ProductionFinding[];
  readonly ok: boolean;
};

/** Whether a variable holds anything: unset and blank are the same absence. */
export function present(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/** One of the passwords or keys `.env.example` ships for local compose. */
export function isLocalOnly(value: string): boolean {
  return LOCAL_ONLY_VALUES.has(value.trim());
}

/** A recipient age accepts: `age1` followed by the Bech32 body. */
export function looksLikeAgeRecipient(value: string): boolean {
  const recipients = value
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (recipients.length === 0) return false;
  return recipients.every((recipient) => /^age1[0-9a-z]{58,}$/.test(recipient));
}

/**
 * A reporting address a researcher can use: `mailto:` or `https:`, and not a
 * documentation placeholder (`example.com`, `example.org`, `example.net`).
 */
export function isReportableContact(value: string): boolean {
  const trimmed = value.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }
  if (url.protocol === "mailto:") {
    const address = trimmed.slice("mailto:".length).split("?")[0] ?? "";
    const at = address.lastIndexOf("@");
    if (at <= 0 || at === address.length - 1) return false;
    return !isDocumentationHost(address.slice(at + 1));
  }
  if (url.protocol === "https:") return !isDocumentationHost(url.hostname);
  return false;
}

/**
 * A VAPID subject a push service will accept: the same shape as a reporting
 * contact, and not `localhost`. `web-push` only warns about a localhost
 * subject and then sends; the push service refuses it, so the evening
 * reminder never leaves the server. Caught here, before the first evening.
 */
export function isVapidSubject(value: string): boolean {
  if (!isReportableContact(value)) return false;
  const host = contactHost(value);
  return host !== "localhost" && !host.endsWith(".localhost");
}

/** The host a `mailto:` or `https:` contact names, lower-cased. */
function contactHost(value: string): string {
  const trimmed = value.trim();
  const url = new URL(trimmed);
  const raw =
    url.protocol === "mailto:"
      ? (trimmed.slice("mailto:".length).split("?")[0]?.split("@").pop() ?? "")
      : url.hostname;
  return raw.trim().toLowerCase().replace(/\.$/, "");
}

/** RFC 2606 names, and any host under them. */
function isDocumentationHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  return (
    name === "example.com" ||
    name === "example.org" ||
    name === "example.net" ||
    name.endsWith(".example.com") ||
    name.endsWith(".example.org") ||
    name.endsWith(".example.net")
  );
}

/**
 * What `MTM_LEGAL_TEXTS_REVIEWED` says. The terms of service and the privacy
 * notice in the message catalogues are templates shipped with the software;
 * `1` is the operator's word that it had them reviewed and adapted for its
 * own service and jurisdiction. Unset, `/terms` and `/privacy` say at their
 * top that they are the unreviewed template. Anything else is a typo that
 * must not be read either way.
 */
export function legalTextsAttestation(
  value: string | undefined,
): "attested" | "unset" | "malformed" {
  if (!present(value)) return "unset";
  return value.trim() === "1" ? "attested" : "malformed";
}

/**
 * For how many days the backup service keeps a dump when `BACKUP_RETENTION_DAYS`
 * is unset: the default of `docker/backup-entrypoint.sh` and `docker-compose.yml`.
 */
export const DEFAULT_BACKUP_RETENTION_DAYS = 14;

/**
 * `BACKUP_RETENTION_DAYS` as the backup service reads it — a whole number of
 * days, one or more, the default when unset — or null for anything else. The
 * privacy notice quotes it: erased data can remain in the backups that long.
 */
export function backupRetentionDaysOf(value: string | undefined): number | null {
  if (!present(value)) return DEFAULT_BACKUP_RETENTION_DAYS;
  const days = value.trim();
  return /^\d+$/.test(days) && Number(days) >= 1 ? Number(days) : null;
}

/** An absolute https URL: what a browser outside the host must reach. */
export function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function isHttpLocalhost(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * Assesses a production `.env` (and optionally a `backup.env`).
 *
 * `allowLocalHttp` is for a dry-run against localhost: https is still required
 * for a real public deployment.
 */
export function assessProductionEnv(
  environment: Readonly<Record<string, string | undefined>>,
  options: {
    readonly backup?: Readonly<Record<string, string | undefined>>;
    readonly allowLocalHttp?: boolean;
  } = {},
): ProductionAssessment {
  const errors: ProductionFinding[] = [];
  const warnings: ProductionFinding[] = [];

  for (const name of PRODUCTION_REQUIRED) {
    if (!present(environment[name])) {
      errors.push({ level: "error", name, reason: "required for production compose" });
    }
  }

  const postgres = [
    "POSTGRES_PASSWORD",
    "POSTGRES_APP_PASSWORD",
    "POSTGRES_BACKUP_PASSWORD",
  ] as const;
  for (const name of postgres) {
    const value = environment[name];
    if (!present(value)) continue;
    if (isLocalOnly(value) || value.length < 24) {
      errors.push({
        level: "error",
        name,
        reason: "must be a long random secret, not a local default",
      });
    }
  }

  const owner = environment.POSTGRES_PASSWORD?.trim();
  const app = environment.POSTGRES_APP_PASSWORD?.trim();
  const backup = environment.POSTGRES_BACKUP_PASSWORD?.trim();
  if (present(owner) && present(app) && owner === app) {
    errors.push({
      level: "error",
      name: "POSTGRES_APP_PASSWORD",
      reason: "must differ from POSTGRES_PASSWORD (owner vs application role)",
    });
  }
  if (present(owner) && present(backup) && owner === backup) {
    errors.push({
      level: "error",
      name: "POSTGRES_BACKUP_PASSWORD",
      reason: "must differ from POSTGRES_PASSWORD",
    });
  }
  if (present(app) && present(backup) && app === backup) {
    errors.push({
      level: "error",
      name: "POSTGRES_BACKUP_PASSWORD",
      reason: "must differ from POSTGRES_APP_PASSWORD",
    });
  }

  const age = environment.AGE_PUBLIC_KEY;
  if (present(age) && !looksLikeAgeRecipient(age)) {
    errors.push({
      level: "error",
      name: "AGE_PUBLIC_KEY",
      reason: "must hold one or more age1… recipients",
    });
  }

  for (const name of ["STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"] as const) {
    const value = environment[name];
    if (!present(value)) continue;
    if (isLocalOnly(value) || value.length < 16) {
      errors.push({
        level: "error",
        name,
        reason: "must not be the local-compose default",
      });
    }
  }

  const contact = environment.MTM_SECURITY_CONTACT;
  if (present(contact) && !isReportableContact(contact)) {
    errors.push({
      level: "error",
      name: "MTM_SECURITY_CONTACT",
      reason: "must be a mailto: or https: URI, not an example.com placeholder",
    });
  }

  if (backupRetentionDaysOf(environment.BACKUP_RETENTION_DAYS) === null) {
    errors.push({
      level: "error",
      name: "BACKUP_RETENTION_DAYS",
      reason: "must be a whole number of days, 1 or more",
    });
  }

  const legalTexts = legalTextsAttestation(environment.MTM_LEGAL_TEXTS_REVIEWED);
  if (legalTexts === "malformed") {
    errors.push({
      level: "error",
      name: "MTM_LEGAL_TEXTS_REVIEWED",
      reason: "must be 1 once the terms and the privacy notice are reviewed, or left unset",
    });
  } else if (legalTexts === "unset") {
    warnings.push({
      level: "warning",
      name: "MTM_LEGAL_TEXTS_REVIEWED",
      reason: "unset, so /terms and /privacy say they are the unreviewed template",
    });
  }

  // The nightly backup only lists and reads the bucket. A store that can mint
  // a second principal (GetObject + ListBucket) sets both halves; RustFS 1.0
  // still cannot, and an unset pair keeps the root key. One half alone would
  // mix the two credentials.
  const backupAccess = environment.STORAGE_BACKUP_ACCESS_KEY;
  const backupSecret = environment.STORAGE_BACKUP_SECRET_KEY;
  const backupAccessSet = present(backupAccess);
  const backupSecretSet = present(backupSecret);
  if (backupAccessSet !== backupSecretSet) {
    errors.push({
      level: "error",
      name: backupAccessSet ? "STORAGE_BACKUP_SECRET_KEY" : "STORAGE_BACKUP_ACCESS_KEY",
      reason: "the backup principal needs both halves, or neither (root key)",
    });
  } else if (backupAccessSet && backupSecretSet) {
    if (
      backupAccess.trim() === environment.STORAGE_ACCESS_KEY?.trim() &&
      present(environment.STORAGE_ACCESS_KEY)
    ) {
      errors.push({
        level: "error",
        name: "STORAGE_BACKUP_ACCESS_KEY",
        reason: "must differ from STORAGE_ACCESS_KEY",
      });
    }
    if (
      isLocalOnly(backupAccess) ||
      backupAccess.length < 16 ||
      isLocalOnly(backupSecret) ||
      backupSecret.length < 16
    ) {
      errors.push({
        level: "error",
        name: "STORAGE_BACKUP_ACCESS_KEY",
        reason: "must not be the local-compose default",
      });
    }
  } else {
    warnings.push({
      level: "warning",
      name: "STORAGE_BACKUP_ACCESS_KEY",
      reason: "unset, so the nightly backup reads the bucket with the app's root key",
    });
  }

  const seed = environment.SEED_PASSWORD;
  if (present(seed)) {
    warnings.push({
      level: "warning",
      name: "SEED_PASSWORD",
      reason: "local seed only — never run pnpm db:seed against production",
    });
  }

  for (const name of ["APP_URL", "STORAGE_PUBLIC_URL"] as const) {
    const value = environment[name];
    if (!present(value)) continue;
    if (isHttpsOrigin(value)) continue;
    if (options.allowLocalHttp && isHttpLocalhost(value)) {
      warnings.push({
        level: "warning",
        name,
        reason: "http://localhost is fine for a dry-run; production needs https",
      });
      continue;
    }
    errors.push({
      level: "error",
      name,
      reason: "must be an https origin the browser reaches",
    });
  }

  const appDomain = environment.APP_DOMAIN?.trim();
  if (present(appDomain) && (appDomain === "localhost" || appDomain.endsWith(".localhost"))) {
    if (!options.allowLocalHttp) {
      errors.push({
        level: "error",
        name: "APP_DOMAIN",
        reason: "localhost is not a public deployment",
      });
    }
  }

  const filesDomain = environment.FILES_DOMAIN?.trim();
  if (present(filesDomain) && present(appDomain) && filesDomain === appDomain) {
    errors.push({
      level: "error",
      name: "FILES_DOMAIN",
      reason: "must be a distinct host from APP_DOMAIN (signed upload URLs)",
    });
  }

  for (const name of PRODUCTION_RECOMMENDED) {
    if (!present(environment[name])) {
      warnings.push({
        level: "warning",
        name,
        reason: "recommended so a failure reaches someone",
      });
    }
  }

  const vapidPublic = environment.VAPID_PUBLIC_KEY;
  const vapidPrivate = environment.VAPID_PRIVATE_KEY;
  const vapidSubject = environment.VAPID_SUBJECT;
  if (present(vapidPublic) !== present(vapidPrivate)) {
    errors.push({
      level: "error",
      name: present(vapidPublic) ? "VAPID_PRIVATE_KEY" : "VAPID_PUBLIC_KEY",
      reason: "web push needs both halves of the key pair",
    });
  }
  // Keys without a subject the push service accepts look configured and then
  // never deliver: the sender treats a missing subject as push being off, and
  // a localhost or documentation subject is refused by the service itself.
  if (
    (present(vapidPublic) || present(vapidPrivate)) &&
    !(present(vapidSubject) && isVapidSubject(vapidSubject))
  ) {
    errors.push({
      level: "error",
      name: "VAPID_SUBJECT",
      reason:
        "web push needs an https: or mailto: contact, not a documentation or localhost address",
    });
  }

  const backupEnv = options.backup;
  if (backupEnv) {
    for (const name of BACKUP_RECOMMENDED) {
      if (!present(backupEnv[name])) {
        warnings.push({
          level: "warning",
          name,
          reason: "set in backup.env so a lost disk is not a lost year",
        });
      }
    }
  } else {
    warnings.push({
      level: "warning",
      name: "backup.env",
      reason: "missing — off-site copy and backup dead-man switch live there",
    });
  }

  return { errors, warnings, ok: errors.length === 0 };
}
