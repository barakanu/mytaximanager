# Evaluation against a SaaS / OWASP threat grid

> **Self-assessment.** This document is the maintainer's own reading of the code
> in this repository. No third party has audited it, and it is not a
> certification.

Dated measurement of how this product stands against the usual SaaS security
pillars (OWASP application flaws, cloud/SaaS specifics, identity abuse, privacy).
Companion matrices: [`asvs-matrix.md`](asvs-matrix.md), residual gaps in
[`residual-risks.md`](residual-risks.md), operator checklist in
[`human-actions.md`](human-actions.md).

**Reading of 2026-10-17:** the maintainer rates ASVS L2 themes V1–V7 and
V10–V14 as Covered; V8 and V9 stay Partial (host disk encryption, edge TLS).
The maintainer found no blocking application gap against the grid below;
remaining work is mostly operator-owned or an accepted product trade-off.

Legend: **Solid** = proven in this repository · **Partial** = mitigated but
limited · **Out of repo** = operator / host · **Accepted** = documented product
choice

---

## 1. Application flaws (OWASP)

### Broken access control / multi-tenant — Solid

Three layers: session cookie → `Actor { id, fleetId, role }` → web guards →
service `assertFleetManager` / ACL → Postgres RLS on `app.fleet_id`.

- Proofs: `packages/services/tests/guarantees/fleet-isolation.test.ts`,
  `packages/services/tests/documents/cross-fleet-idor.test.ts`,
  `authorization.test.ts` (web + services), attachment ACL
- Person-scoped tables (users, MFA, devices) sit outside fleet RLS; seats are
  checked in application code for Art. 15/20 export and account trails
  (`personal-data-export`, `audit/history`)

### Authentication and sessions — Solid (product choices)

- Opaque session cookies (no JWT), SHA-256 digests only, `__Host-` + HttpOnly +
  Secure + SameSite=Lax
- Argon2id passwords/PINs, HIBP on set, mandatory MFA (passkey or TOTP) before a
  session opens — [`SECURITY.md`](../../SECURITY.md)
- Five-minute step-up for irreversible acts; PIN unlock only while a trusted
  device’s MFA stamp is younger than fourteen days
- **Accepted:** thirty-day sessions (field phone); PIN inside the MFA window =
  stolen phone plus known PIN

### Injection — Solid

Parameterized Prisma; Zod at every write boundary; no production
`$queryRawUnsafe` / `$executeRawUnsafe`.

### Security misconfiguration — Solid in-app / Partial at edge

`refuseInsecureProduction`, compose hardening tests, CSP and safe client
errors. **Out of repo:** edge TLS, GitHub secret scanning
(`human-actions.md`).

### Sensitive data exposure — Solid in transit and for secrets / Partial at rest

HTTPS/HSTS contract, Argon2id, age-encrypted backups. **Partial:** no product
encryption of Postgres/disk. TOTP seeds are bytes; `totp_credentials`,
`webauthn_credentials`, `webauthn_challenges` and `mfa_pending` are visible
only to the stamped holder (`current_actor()`). `users` stays global: sign-in
finds the row before any actor exists, and the password there is an Argon2id
digest. Fleet membership lists already go through `memberships`, which are
under RLS.

---

## 2. SaaS and cloud threats

### OAuth / API / leaked secrets — Solid (small surface)

No third-party OAuth integrations. Secrets stay out of git
(`check:private-data` before every commit, gitleaks over the history in CI). Object store served only via signed
URLs. **Partial:** the nightly backup uses a second principal only when
`STORAGE_BACKUP_*` is set. RustFS 1.0 cannot mint that user, so an unset pair
still shares the root key (ops).

### Software supply chain — Solid

Weekly Dependabot, CodeQL code scanning, Trivy HIGH/CRITICAL, SBOM on
release. **Accepted:** scanner ignore-unfixed zero-days.

### Denial of service / resource exhaustion — Partial

Persistent throttles on sign-in / PIN / reauth (reserve-before-verify),
admission burst, process-wide Argon2 pool, Traefik in-flight and body caps. No
general rate limit on authenticated business APIs; volumetric flood is an edge
playbook concern.

---

## 3. Identity and administrator access

### Credential stuffing — Solid

Database windows keyed by identity×IP, IP (/64), and account; decoy KDF;
uniform failures; MFA after password. No CAPTCHA (edge playbook).

### Administrator / platform accounts — Solid in product / Partial in ops

Every account owes MFA; `platform_operators` gated (404 for others); step-up on
sensitive acts. **Accepted:** insider with owner DB URL (migrations need it);
single-VPS blast radius.

---

## 4. Compliance and privacy — Solid in product / Partial in counsel

Export (Art. 15/20), erasure, privacy page, PII scrub on logs/trail,
`check:private-data`. In-repo packaging drafted:
[`compliance-posture.md`](compliance-posture.md),
[`record-of-processing.md`](record-of-processing.md) (Art. 30),
[`dpa-outline.md`](dpa-outline.md),
[`internal-security-policy.md`](internal-security-policy.md).
**Partial:** counsel review of those drafts and of retention wording on
`/privacy`; host disk encryption.

---

## The five immediate reflexes from the grid

| Reflex                         | Status  | Evidence                                                                |
| ------------------------------ | ------- | ----------------------------------------------------------------------- |
| Tenant isolation               | Solid   | RLS + Actor + isolation / cross-fleet IDOR tests                        |
| Logging and monitoring         | Partial | `security-events.md` + `/admin/security`; nothing pages on these events |
| Strong auth + MFA              | Solid   | Argon2id + mandatory MFA + step-up                                      |
| Automated SAST / dependency CI | Solid   | CodeQL, Trivy, Dependabot (no dedicated DAST)                           |
| Encrypt everything             | Partial | Transit + age backups; DB/disk out of product                           |

---

## What to harden next (if anything)

Nothing in-application is required to match this grid. Useful order:

1. Operator checklist: edge TLS, an off-site copy of the backups, secret
   scanning (`human-actions.md`)
2. Keep or tighten the accepted session / PIN MFA window choices
3. Already in product: named `AUTHORIZATION_DENIED` gates; cross-fleet IDOR
   proofs on writers and on person-scoped export/trail. A general authenticated
   API rate limit waits on measured abuse (home rule: no security machinery
   without a measured problem)
