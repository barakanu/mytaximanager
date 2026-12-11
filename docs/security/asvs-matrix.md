# ASVS 5.0 Level 2 — coverage matrix

> **Self-assessment.** This document is the maintainer's own reading of the code
> in this repository. No third party has audited it, and it is not a
> certification.

Maps OWASP ASVS L2 themes to proofs in this repository.
"Covered" means an automated test or static check fails if the control is
removed. "Partial" means documentation or operator action remains.

| ASVS theme                        | Status  | Evidence                                                                                                                                                                          |
| --------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 Encoding / sanitization        | Covered | Zod schemas; `request-origin`; CSP nonce                                                                                                                                          |
| V2 Validation                     | Covered | `@mtm/domain/validation`; API/action tables                                                                                                                                       |
| V3 Authentication                 | Covered | Passkeys/TOTP for every account; Argon2id; HIBP; throttles                                                                                                                        |
| V4 Session management             | Covered | 30-day opaque sessions; revoke; cookie flags; step-up; 14-day trusted-device MFA stamp                                                                                            |
| V5 Authorization                  | Covered | Actor + authz tables; cross-fleet IDOR writers; seat checks on export/trail                                                                                                       |
| V6 Cryptography                   | Covered | Argon2id; age backups; TLS/HSTS contract                                                                                                                                          |
| V7 Error handling                 | Covered | `describeFailure` — no stack/SQL to client                                                                                                                                        |
| V8 Data protection                | Partial | Erasure paths; trail scrub; host disk encryption out of repo. TOTP seeds are bytes the holder's row-level policy hides from every other connection; the disk itself is the host's |
| V9 Communication                  | Partial | App HSTS; edge TLS 1.2+ (operator)                                                                                                                                                |
| V10 Malicious code / supply chain | Covered | Trivy CI+release; SBOM on release; workflow permissions                                                                                                                           |
| V11 Business logic                | Covered | Ledger append-only guarantees; offline sync owner check                                                                                                                           |
| V12 Files / attachments           | Covered | Type/size/magic bytes; opaque keys; disposition                                                                                                                                   |
| V13 API                           | Covered | Origin check; auth throttles; authz tables. Signed-in business routes have no general rate limit (see evaluation, denial of service)                                              |
| V14 Configuration                 | Covered | `refuseInsecureProduction`; image pins; compose hardening                                                                                                                         |

Full ASVS checklist line-by-line is not duplicated here; themes with gaps are
called out in `residual-risks.md`.
