# Internal security policy

Short rules for anyone who builds, reviews or operates this product. Product
controls are normative in [SECURITY.md](../../SECURITY.md); this page is the
organisational counterpart. Incident steps: [playbooks.md](playbooks.md).
Host checklist: [a-faire-par-un-humain.md](a-faire-par-un-humain.md).

---

## Accounts and authentication

- Every product account owes a second factor (passkey or TOTP). Do not ask for
  exceptions in production env flags that `refuseInsecureProduction` rejects.
- Prefer a password manager; never reuse production passwords on other sites.
- Irreversible acts require step-up; do not bypass it in support scripts.
- Break-glass and schema-owner credentials are held by named operators only;
  rotate after staff change ([key-rotation.md](key-rotation.md)).

## Secrets and private data

- Secrets live in the host environment (or the operator’s secret store), never
  in git. `pnpm check:private-data` (and gitleaks in CI) refuse dumps,
  `.env` files, real phone numbers, transfer references and chat exports.
- Do not paste production PII, dump paths or age identities into issues, chat
  or pull requests.
- Seed and fixture identities stay placeholders ([AGENTS.md](../../AGENTS.md)).

## Allowed tools

- The JavaScript toolchain is the one pinned in this repository (pnpm, Exact
  versions in lockfile / mise). Do not introduce a second package manager or
  linter.
- No new runtime dependency without an explicit human go-ahead
  ([AGENTS.md](../../AGENTS.md)).
- Do not send application errors or ledger content to third-party SaaS
  observability products unless counsel and the operator approve a subprocessor
  change ([record-of-processing.md](record-of-processing.md)).

## Access to production

- Deploying, migrating or opening a production shell needs a human go-ahead for
  that operation — a general past approval does not carry forward.
- Prefer the least credential that works: application role for app work;
  schema owner only for migrations; backup role only for dumps.
- MFA on host and GitHub admin paths is mandatory for operators (checklist in
  [a-faire-par-un-humain.md](a-faire-par-un-humain.md)).

## Changes and review

- Security-sensitive paths should get a second pair of eyes when branch
  protection is enabled (operator-owned).
- Dependabot, CodeQL and Trivy findings are fixed or explicitly accepted; do
  not merge with a red security job.

## Incidents

1. Contain using [playbooks.md](playbooks.md).
2. Preserve trail and logs; do not destroy evidence to “clean up”.
3. Notify per the customer DPA and [SECURITY.md](../../SECURITY.md) reporting
   channel once impact is understood.
4. Rotate credentials that may have been exposed; record what changed.

## What this policy does not cover

Legal filings, employment contracts and host firewall diagrams live with the
operator outside this repository. Compliance packaging for customers:
[compliance-posture.md](compliance-posture.md).
