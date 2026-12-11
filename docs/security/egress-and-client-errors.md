# Egress allowlist and client-facing errors

## Outbound HTTP

Server-side `fetch` goes through `guardedFetch` / `assertAllowedOutboundUrl`
(`packages/platform/src/security/egress.ts`). Allowed hosts:

- `api.pwnedpasswords.com` (compiled in — HIBP range API)
- the host of `WORKER_HEALTHCHECK_URL` when the worker pings (passed in by
  the caller; the egress module does not read the environment)

HTTPS only, except http on loopback and to the `WORKER_HEALTHCHECK_URL` host,
whose scheme the operator writes with the rest of the URL (a monitor reached
over a private network has no TLS). Credentials in the URL are refused.

Not covered by this allowlist (operator-configured or inherently variable):

- SMTP (`SMTP_HOST` — no user-supplied URL)
- Object store SDK endpoint
- Web Push subscription endpoints

## Headers and CSRF

- Static headers: `apps/web/next.config.ts`, proved by
  `apps/web/src/headers.contract.test.ts`
- CSP: `apps/web/src/lib/csp.ts` and its suite
- State-changing `/api/*` origin check: `apps/web/src/lib/request-origin.ts`
  (Server Actions already get Next's Origin/Host check)

## Uploads

Type, size, magic-byte checks and opaque object keys live in
`@mtm/domain/attachments` and `@mtm/platform/storage` object keys; executable and
HTML-like types are refused in the domain suite.

## Client errors

`describeFailure` answers only catalogue keys and codes. Unexpected errors log
the error _name_ and never the message, stack or SQL — proved in
`packages/services/src/shared/failures.test.ts`.
