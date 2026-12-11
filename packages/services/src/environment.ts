/**
 * What the processes read from their own environment.
 *
 * The rules live in `@mtm/platform/security` and `@mtm/platform/storage`, which the web app never
 * imports (`docs/architecture.md`, layer table); this is where it reaches
 * them. Its own entry point, `@mtm/services/environment`, because it is read
 * before the rest of the services are — by the server's instrumentation at
 * start, by the session cookie and the proxy's content security policy on
 * every request — and loading the whole package for that would drag the
 * database client in with it.
 */

import {
  assertSecretConfiguration,
  backupRetentionDays,
  clientAddressFromForwardedFor,
  legalTextsReviewed,
  parseTrustedProxyHops,
  refuseForeignSecrets,
  refuseInsecureProduction,
} from "@mtm/platform/security";

// Whether cookies are Secure: the one reader of COOKIE_SECURE.
export { cookieSecurity } from "@mtm/platform/security/cookie-security";
// The origin upload and download links are signed for, which the page's
// content security policy must let the browser reach.
export { storagePublicOrigin } from "@mtm/platform/storage/settings";
// Outbound HTTP allowlist: the worker's dead-man ping (and any other
// process that fetches) reaches it here rather than importing `@mtm/platform/security`.
export { guardedFetch, httpEgressAllowlist } from "@mtm/platform/security";
// What the terms and the privacy notice read from the deployment: whether the
// operator attests to them (MTM_LEGAL_TEXTS_REVIEWED), and how long a backup is
// kept (BACKUP_RETENTION_DAYS), which the privacy notice quotes.
export { backupRetentionDays, legalTextsReviewed };

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * What a process refuses to start with, checked before anything connects.
 *
 * The web server's instrumentation and the worker's start call this first, so
 * both processes hold the same gate. Each refusal names the variable, never its
 * value:
 *
 *   — another service's credential in this process (`MTM_REFUSE_FOREIGN_SECRETS`,
 *     which the images set);
 *   — an insecure deployment setting (`MTM_REFUSE_INSECURE_PRODUCTION`, the
 *     same): an http origin, the local object-store key, Secure cookies forced
 *     off, a lowered password work factor;
 *   — a malformed `TRUSTED_PROXY_HOPS`, `MTM_ARGON2_MEMORY_KIB` or
 *     `MTM_SCRYPT_COST`, which read lazily would fail every sign-in as an
 *     unexplained internal error instead of stopping the process with its
 *     name in the log;
 *   — a malformed `MTM_LEGAL_TEXTS_REVIEWED` or `BACKUP_RETENTION_DAYS`, which
 *     read lazily would fail the terms and the privacy notice instead, the two
 *     pages a visitor reads before signing up.
 */
export function refuseUnsafeStart(environment: Environment = process.env): void {
  refuseForeignSecrets(environment);
  refuseInsecureProduction(environment);
  parseTrustedProxyHops(environment.TRUSTED_PROXY_HOPS);
  assertSecretConfiguration(environment);
  legalTextsReviewed(environment);
  backupRetentionDays(environment);
}

/**
 * The address a request came from, as far as this deployment's proxies vouch
 * for it — or `null`, in which case only the per-identity throttle applies.
 *
 * The rule (count `TRUSTED_PROXY_HOPS` entries from the right of
 * `X-Forwarded-For`) is `clientAddressFromForwardedFor`; this is where the
 * header and the environment meet it.
 */
export function clientAddressFrom(
  forwardedFor: string | null | undefined,
  environment: Environment = process.env,
): string | null {
  return clientAddressFromForwardedFor(
    forwardedFor,
    parseTrustedProxyHops(environment.TRUSTED_PROXY_HOPS),
  );
}
