/**
 * Whether this deployment's cookies are Secure: the one reader of
 * `COOKIE_SECURE`.
 *
 * The session and device cookies (`apps/web/src/lib/session.ts`), the
 * Strict-Transport-Security header (`apps/web/next.config.ts`) and the
 * production refusal (`insecure-production.ts`) each read the variable once,
 * with three slightly different rules. They read it here now, so the three can
 * never disagree about whether the application is served over TLS.
 *
 * `COOKIE_SECURE` is an override for TLS terminated at a proxy in front of an
 * internal `http://` `APP_URL`: `true`/`1` forces Secure on. `false`/`0` forces
 * it off, which a development server over plain http against an https
 * `APP_URL` needs; a deployment that does it never starts, because the
 * production refusal turns that down. Any other value is no override at all.
 * Without one, a production build is Secure, and anything else is Secure when
 * `APP_URL` is https.
 *
 * Imports nothing: `apps/web/next.config.ts` loads it as build configuration,
 * outside the application's module graph.
 */

export interface CookieSecurity {
  /** Cookies are set Secure, and named with the `__Host-` prefix. */
  readonly secure: boolean;
  /** `COOKIE_SECURE` decided it, rather than the build or `APP_URL`. */
  readonly forced: boolean;
}

export function cookieSecurity(
  environment: Readonly<Record<string, string | undefined>>,
): CookieSecurity {
  const override = environment.COOKIE_SECURE?.trim().toLowerCase();
  if (override === "true" || override === "1") return { secure: true, forced: true };
  if (override === "false" || override === "0") return { secure: false, forced: true };
  if (environment.NODE_ENV === "production") return { secure: true, forced: false };
  return { secure: environment.APP_URL?.startsWith("https://") === true, forced: false };
}
