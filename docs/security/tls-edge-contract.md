# TLS and HSTS contract

The application never terminates TLS itself: the host edge (Traefik or
equivalent) does. What this repository guarantees is the application's half
of the contract.

## Edge (operator)

- Minimum TLS version: **1.2**. Prefer TLS 1.3 only where clients allow.
- Certificates and ACME live with the edge, not in this repository.
- HTTP on the public name redirects to HTTPS.

## Application (this repository)

- When cookies are Secure (`COOKIE_SECURE` / production `APP_URL` https),
  every non-framework response carries
  `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
  (`apps/web/next.config.ts`). Proved by
  `apps/web/src/headers.contract.test.ts`.
- A deployment that forces Secure cookies off, or serves the app over http
  while claiming production, refuses to start
  (`refuseInsecureProduction`).

## What is out of scope here

Cipher suite lists and OCSP stapling are edge configuration. They are not
duplicated in application code.
