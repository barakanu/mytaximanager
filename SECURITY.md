# Security policy

## Reporting a vulnerability

Do not open a public issue for a security problem.

Report it privately through GitHub's **Report a vulnerability** button under the
repository's Security tab (private vulnerability reporting). Please include what
you found, how to reproduce it, and what an attacker could obtain.

You can expect an acknowledgement within a few days. Please allow reasonable
time for a fix before disclosing anything publicly.

## What matters most here

A deployment holds the complete financial record of every fleet it serves.
Ranked by how much damage they would cause:

1. **Anything that lets one account read or write another's data.** Only the
   manager may record operations; partners may only read and record their own
   contributions.
2. **Anything that corrupts the ledger.** Balances are recomputed from the
   entries, so a forged or lost entry silently falsifies every figure derived
   from it. The ledger is append-only and enforced as such by database
   triggers.
3. **Session theft.** Sessions are deliberately long-lived, because the manager
   works from a phone on an unreliable connection. Session tokens are opaque,
   stored only as SHA-256 digests, and revocable server-side.
4. **Anything exposing personal data** about drivers: names, phone numbers,
   advances granted.

## Practices in place

- Passwords and PINs are hashed with **Argon2id** (64 MiB, three iterations,
  one lane) via `hash-wasm`, with per-secret salts. Legacy `$scrypt$…` digests
  still verify; a successful check rehashes them to Argon2id. The derivation
  runs off the event loop so a sign-in does not stall every other request.
- A stored digest records the parameters it was made with, in the PHC string
  format — `$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>`. Anything else,
  including a digest with an unknown field or a cost past what the machine
  would allocate, is refused. Signing in re-stores a digest made at an older
  factor, which is the only moment the plaintext exists to do it with.
  `MTM_ARGON2_MEMORY_KIB` lowers memory for the integration suite; it can never
  raise it, and the runner and worker images refuse to start with it at all
  (`MTM_REFUSE_INSECURE_PRODUCTION`).
- Every account enrols a **second factor** (WebAuthn passkey or TOTP). After
  the password matches, an account with none is gated to enrollment; an
  account that already has one must complete an assertion before a session
  opens. Settings lists, adds and removes factors (the last factor cannot be
  removed; removal asks for a step-up); a password reset, break-glass or
  erasure clears every factor. A trusted-device PIN unlock skips MFA only while
  that browser's MFA stamp is younger than fourteen days; afterwards a correct
  PIN reopens the MFA-pending step. Sessions last thirty days and are
  revocable server-side. Irreversible acts ask for a fresh password, passkey or
  TOTP on that session (five-minute window).
- A password somebody chooses cannot be a common word, a keyboard run, a
  repeated pattern, or their own identifier, and is checked against the
  Have I Been Pwned Passwords range API (k-anonymity; fail closed if unreachable).
  One that was already stored and is guessable is caught at the next sign-in,
  which stops at the screen where a password is chosen. The sign-in form itself
  still accepts it: otherwise the holder could not get in to replace it.
- A burst of credential checks past what one process will start is answered
  "busy" before anything is written. The persistent windows remain the
  lockout; the burst only keeps a flood from becoming one database write per
  request.
- Session cookies are `HttpOnly`, `SameSite=Lax` and `Secure` in production,
  and carry the `__Host-` prefix so a sibling host — the object store's name —
  cannot shadow them. `COOKIE_SECURE` exists to force `Secure` on where TLS is
  terminated at a proxy; it cannot force it off, because a deployment that set
  it to `false` would hand out cookies a plain-http request carries. The
  runner and worker images refuse to start with it.
- Every request body and every form field that becomes a record — amounts,
  dates, ids, credentials, the offline queue's batches — is parsed by a Zod
  schema before it reaches a service: the shared shapes in
  `packages/domain/src/validation/`, the id readers in
  `apps/web/src/lib/form-action.ts`, and the body schemas in the routes under
  `apps/web/src/app/api/`. What is left is a closed set of single values — a
  checkbox boolean, the interface language, the opaque device marker looked up
  by digest — checked at the boundary and constrained again by the database.
- Business invariants are enforced by database constraints, not only by
  application code.
- Dependencies are updated weekly by Dependabot. CodeQL (GitHub code scanning,
  default setup) analyses every pull request and the default branch weekly; its
  alerts land in the Security tab. `security.yml` runs gitleaks over the
  history, Semgrep, `pnpm audit` and, on pull requests, dependency review.
- A dated reading of the usual SaaS / OWASP threat grid against this product
  lives in [`docs/security/saas-owasp-evaluation.md`](docs/security/saas-owasp-evaluation.md).
  Like the other papers under `docs/security/`, it is a self-assessment by the
  maintainer: no third party has audited this software, and none of these
  documents is a certification.
- GDPR / hygiene packaging for counsel and customers, written from the
  maintainer's own starting point — it does not determine which law applies
  to a deployment:
  [`docs/security/compliance-posture.md`](docs/security/compliance-posture.md)
  (map),
  [`docs/security/record-of-processing.md`](docs/security/record-of-processing.md)
  (Art. 30),
  [`docs/security/dpa-outline.md`](docs/security/dpa-outline.md)
  (processor outline),
  [`docs/security/internal-security-policy.md`](docs/security/internal-security-policy.md)
  (organisational rules).

## Supported versions

Only `main` and the latest tagged release are supported (`git tag`,
`CHANGELOG.md`). There is no long-term branch: a fix lands on
`main` and in the next tag.
