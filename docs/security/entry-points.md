# Entry points

Paths an attacker can hit. Ranked concerns: [`SECURITY.md`](../../SECURITY.md).

| Entry                                                                                                                           | Auth                        | Notes                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------ |
| `/sign-in`, `/mfa`, `/enroll-mfa`, `/unlock`, `/change-password`                                                                | Public / gated              | Credential + MFA; unlock may reopen MFA    |
| Server actions under `app/actions/`                                                                                             | Session                     | Authorization table                        |
| `/api/sync`, `/api/attachments*`, `/api/export/*`, `/api/push`, `/api/privacy/export`, `/api/closing/preview`, `/api/page-view` | Session (+ origin)          | Authorization table                        |
| `/api/webauthn/register/*`                                                                                                      | Session (incl. enroll gate) | Passkey bind                               |
| `/api/webauthn/assert/*`, `/api/totp/assert`                                                                                    | MFA-pending cookie          | Sign-in second factor                      |
| `/api/webauthn/step-up/*`, `/api/totp/step-up`                                                                                  | Session                     | Reauth window (irreversible acts)          |
| `/api/totp/enroll/*`                                                                                                            | Session (incl. enroll gate) | TOTP enroll                                |
| `/api/health`, `/api/health/live`                                                                                               | Public                      | No secrets                                 |
| Object store signed URLs                                                                                                        | Capability URL              | Time-limited; CSP connect-src              |
| Worker process                                                                                                                  | None (no inbound HTTP)      | Outbound HIBP N/A; health ping allowlisted |
| Postgres / migrate                                                                                                              | Admin URL                   | Host network only                          |
