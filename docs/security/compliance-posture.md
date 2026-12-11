# Compliance posture

> **Self-assessment.** This document is the maintainer's own reading of the code
> in this repository. No third party has audited it, and it is not a
> certification.

How this product maps a usual SaaS privacy-and-hygiene brief (GDPR foundations,
NIS 2 / ANSSI-style resilience) onto controls that already ship in this
repository. Companion papers: [record of processing](record-of-processing.md),
[DPA outline](dpa-outline.md), [internal security policy](internal-security-policy.md).
Threat-grid measurement: [saas-owasp-evaluation.md](saas-owasp-evaluation.md).
Operator checklist outside the app: [human-actions.md](human-actions.md).

This is engineering evidence for counsel, operators and demanding customers. It
is not a certification, a legal opinion, or a claim that the deployment is a
NIS 2 “essential” or “important” entity.

The GDPR, NIS 2, ANSSI and EU-hosting framing here and in the companion papers
is the maintainer's own starting point: these documents do not determine which
law applies to a deployment, to its operator or to its customers.

---

## GDPR foundations

| Expectation                           | Status                 | Where it lives                                                                                             |
| ------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| Privacy by design / data minimisation | In product             | No in-app chat; EXIF stripped; PII scrub on logs/trail; `pnpm check:private-data`                          |
| Encryption in transit                 | Contract + app headers | [tls-edge-contract.md](tls-edge-contract.md); HSTS; `__Host-` Secure cookies                               |
| Encryption of backups                 | In product             | age ciphertext; [backups-and-restore.md](backups-and-restore.md)                                           |
| Encryption of database disk           | Operator               | Host volume encryption — not claimed by the application ([asvs-matrix.md](asvs-matrix.md) V8 Partial)      |
| Access / portability (Art. 15 / 20)   | In product             | `exportPersonalData`; `/api/privacy/export`; Settings export link                                          |
| Erasure / anonymisation               | In product (B2B path)  | Manager deactivates then erases an account; anonymises a driver who has left; ledger rows stay append-only |
| Public notice                         | In product             | `/privacy`, `/terms`; identity from the console                                                            |
| Record of processing (Art. 30)        | Documented here        | [record-of-processing.md](record-of-processing.md)                                                         |
| Processor terms                       | Outline for counsel    | [dpa-outline.md](dpa-outline.md)                                                                           |

---

## NIS 2 / ANSSI-style hygiene

| Expectation                        | Status          | Where it lives                                                                                       |
| ---------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------- |
| Strong authentication / MFA        | In product      | Every account owes passkey or TOTP; step-up for irreversible acts; [SECURITY.md](../../SECURITY.md)  |
| Least privilege / tenant isolation | In product      | `Actor` + fleet RLS; platform console gated; [saas-owasp-evaluation.md](saas-owasp-evaluation.md) §1 |
| Environment separation             | Deployment      | Dev compose vs production stack; production refuses insecure env (`refuseInsecureProduction`)        |
| Immutable-enough audit trail       | In product      | `audit_events` (writes, `VIEW`, `EXPORT`, failures); address/device clearable on erasure only        |
| Vulnerability management           | In CI           | Weekly Dependabot; CodeQL code scanning; Trivy HIGH/CRITICAL; SBOM on release                        |
| Encrypted backups + restore proof  | In product + CI | Nightly age dumps; `scripts/backup-drill.sh` on image changes and weekly                             |
| Incident response                  | Documented      | [playbooks.md](playbooks.md); [security-events.md](security-events.md)                               |
| Production admin MFA on host tools | Operator        | Host/GitHub — [human-actions.md](human-actions.md)                                                   |

---

## Not claimed

These are either out of product scope, operator-owned, or accepted product
choices. Do not sell them as shipped features.

| Topic                                                     | Why it is not claimed                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any legal qualification of what is stored about drivers   | The books are a cash ledger. A fleet may also record a driver's papers — licence, medical certificate, professional card, other: for each, a number, dates, free notes and an attached copy. Whether any of it falls under rules for particular kinds of data is for the operator's counsel to say; the software asserts no qualification |
| NIS 2 essential/important entity status                   | A legal classification of the operator or customer, not something the software asserts                                                                                                                                                                                                                                                    |
| Postgres / object-store disk encryption                   | Host and bucket IAM; Partial in ASVS V8                                                                                                                                                                                                                                                                                                   |
| WORM / object-lock media                                  | Not on the attachments bucket, whose deletions must erase; [backups-and-restore.md](backups-and-restore.md)                                                                                                                                                                                                                               |
| Marketing cookie consent (CMP)                            | Only functional cookies (session, locale, theme, MFA pending)                                                                                                                                                                                                                                                                             |
| Self-service account erasure                              | Fleet manager owns seats; the holder exports their own package from Settings                                                                                                                                                                                                                                                              |
| Full-tenant purge in the app                              | A fleet row is never deleted; end-of-contract return/erase is an operator procedure ([dpa-outline.md](dpa-outline.md))                                                                                                                                                                                                                    |
| Rewriting free-text logbook lines on driver anonymisation | Accepted limit; the figures stay reconcilable                                                                                                                                                                                                                                                                                             |
| Edge TLS 1.3-only / paging on security events             | The edge is outside this repository; nothing pages, `/admin/security` is read by a person                                                                                                                                                                                                                                                 |

---

## How to use this with a prospect

1. Point at this page and [SECURITY.md](../../SECURITY.md) for posture, and say
   what they are: the maintainer's self-assessment, not an audit report and not
   a certification.
2. Hand counsel [record-of-processing.md](record-of-processing.md) and
   [dpa-outline.md](dpa-outline.md) to fill legal identity and subprocessors.
3. Keep [human-actions.md](human-actions.md) honest: what the
   host still owes is not “done because the app is green”.
