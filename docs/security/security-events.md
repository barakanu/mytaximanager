# Security event catalogue

Events the trail already records, and when each deserves a look.
Application audit actions live on `audit_events`; connection refusals on
`connection_events` / `sign_in_attempts`.

## Catalogue

| Signal                                     | Source          | Look when                                                                                                 |
| ------------------------------------------ | --------------- | --------------------------------------------------------------------------------------------------------- |
| `SIGN_IN_FAILED`                           | audit / sign-in | Burst above the per-account or per-IP window                                                              |
| `UNLOCK_FAILED`                            | audit           | Same as sign-in for PIN                                                                                   |
| `MFA_FAILED`                               | audit           | Repeated failures on one pending token                                                                    |
| `WEBAUTHN_REGISTERED` / `WEBAUTHN_REMOVED` | audit           | Unexpected removal on a manager account                                                                   |
| `PASSWORD_CHANGED` / `PASSWORD_RESET`      | audit           | Informational; correlate with admin acts                                                                  |
| `SESSION_REVOKED` / `SESSIONS_CLOSED`      | audit           | Mass close outside a password change                                                                      |
| `EXPORT`                                   | audit           | Unusual volume or off-hours partner export                                                                |
| `AUTHORIZATION_DENIED`                     | audit           | Burst of refusals from one account (`after.gate`)                                                         |
| `auth.busy`                                | JSON log        | Credential checks shed (`reason` `limiter` or the admission path). Alert; `/admin/security` does not page |
| Role change                                | `users` + audit | Any `REACTIVATE` / role update on a privileged account                                                    |

## Log integrity and PII

- Security-relevant lines use `@mtm/platform/observability` JSON: event name, error
  _name_, never SQL or stack to the client (`describeFailure`).
- Driver telephone numbers and transfer references must not appear in security
  logs; `check:private-data` refuses them in the tree.
- Address and device on the trail may be cleared by erasure; other columns stay.

## Where they are read

Nothing exports these events to a metrics or alerting system, and nothing
pages on them: they are rows in the database. `platformSecurityPressure` counts
`SIGN_IN_FAILED`, `MFA_FAILED`, `AUTHORIZATION_DENIED` and `EXPORT` over the
last hour and shows them on `/admin/security`; that view, and the trail, are
where an operator reads this catalogue.
