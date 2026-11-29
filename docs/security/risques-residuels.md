# Residual risks

What remains accepted or operator-owned. Current practice:
[`SECURITY.md`](../../SECURITY.md). How the product scores against the usual
SaaS / OWASP grid: [`evaluation-saas-owasp.md`](evaluation-saas-owasp.md).
GDPR / hygiene packaging: [`compliance-posture.md`](compliance-posture.md).

| Risk                         | Why it remains                                                                           | Mitigation / owner                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Edge TLS misconfiguration    | Edge lives outside this repo                                                             | `tls-edge-contract.md`; human checklist                              |
| Authz deny noise vs signal   | Many gates now write `AUTHORIZATION_DENIED` (attachments, contributions, trail, console) | Watch bursts per gate in `after.gate`                                |
| Web Push URL variability     | Subscription endpoints are browser-defined                                               | Not on HTTP egress allowlist; HTTPS only via web-push lib            |
| Backup media WORM            | No object-lock claim in-repo                                                             | The storage the operator picks for `BACKUP_DIR` and `BACKUP_REMOTE`  |
| Long sessions (30 days)      | Product constraint (field phone)                                                         | MFA at sign-in; revocable server-side; password/passkey/TOTP step-up |
| PIN unlock within MFA window | Field UX: four digits after a recent second factor (`TRUSTED_DEVICE_MFA_DAYS`)           | Stale stamp → MFA pending; forget any trusted device; sign out all   |
| Console pressure not paging  | Counts live in the app; nothing exports them to an alerting system                       | `platformSecurityPressure` on `/admin/security`, read by a person    |
| Single VPS blast radius      | Deployment topology                                                                      | Host backups; restore drill; rotate after incident                   |
| Supply-chain zero-day        | Scanner ignore-unfixed                                                                   | Weekly Dependabot; CodeQL; human review                              |
| Insider with admin DB URL    | Needed for migrations                                                                    | Procedural; trail; least privilege for app role                      |
| Shared object-store root key | RustFS 1.0 has no scriptable scoped user                                                 | Set `STORAGE_BACKUP_*` when the store can mint a read-only principal |
