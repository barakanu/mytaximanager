# Actions that need a human: an operator's checklist template

This is a generic template for whoever operates a deployment of this software.
It is not the state of any deployment, the maintainer's included: every box is
left unticked on purpose. Copy it into your own runbook and tick it there.

Nothing here is automated by this repository. The in-repo posture against the
usual SaaS / OWASP grid is the maintainer's self-assessment in
[`saas-owasp-evaluation.md`](saas-owasp-evaluation.md); the items below are what
that reading leaves to the operator.

## The repository you deploy from

- [ ] Secret scanning / push protection, Dependabot alerts, code scanning and
      private vulnerability reporting enabled on the repository your images
      are built from (a fork starts with none of them)
- [ ] Set `MTM_SECURITY_CONTACT` to a real `mailto:` or `https:` URI before the
      next production deploy. The process refuses to start while it is empty
      or an `example.com` placeholder (`/.well-known/security.txt` reads it;
      Canonical follows `APP_URL`, Policy is this software's `SECURITY.md`)
- [ ] Have the terms and the privacy notice reviewed and adapted for your
      service, then set `MTM_LEGAL_TEXTS_REVIEWED=1`; until then both pages say
      they are the template shipped with the software
      ([operations.md](../operations.md#legal-texts-are-templates))

## Edge and host

- [ ] TLS 1.2+ only; HSTS at the edge consistent with the app header
- [ ] Confirm no Docker socket mounted into the application stack
- [ ] Backups off the host's disk: they are written to `BACKUP_DIR`, which no
      application container mounts; `BACKUP_REMOTE` in `backup.env` copies
      them off-site with a key the application never sees
- [ ] age identity backed up offline; recipients list reviewed after staff change
- [ ] Set `WORKER_HEALTHCHECK_URL` and `BACKUP_HEALTHCHECK_URL` (Healthchecks-style
      dead-man). The compose file already pings them; an empty value means a
      stopped worker or a missed night reaches nobody
- [ ] Alert on JSON log event `auth.busy` and on bursts of `AUTHORIZATION_DENIED`
      (`/admin/security` shows the counts; it does not page)
- [ ] When the object store can mint a user: `STORAGE_BACKUP_ACCESS_KEY` and
      `STORAGE_BACKUP_SECRET_KEY`, list and get on the photographs bucket only,
      different from the app's root key. RustFS 1.0 cannot; leave the pair unset
      there and accept the shared root key until the store changes
- [ ] The photographs bucket has neither versioning nor object lock (a delete
      must remove the bytes). See `docs/security/backups-and-restore.md`

## Production drills

- [ ] Annual restore from a production dump onto a disposable host; record RTO
- [ ] Rotate Postgres app + backup passwords; confirm app reconnects
- [ ] Rotate VAPID keys in a maintenance window (re-subscribe cost)
- [ ] Erasure versus backups: an erased account can return from an age dump
      until `BACKUP_RETENTION_DAYS` (default 14) drops it. The privacy notice
      template says so and quotes the retention the stack is configured with;
      an off-site copy kept longer by other means is yours to mention. There
      is no button that rewrites old ciphertext

## Passkeys and breached-password check

Every account owes a second factor (passkey or TOTP): a product rule, with
nothing for the operator to do.

- [ ] Confirm HIBP egress from the app host is allowed

## Before a second app container

- [ ] Set `MTM_PG_POOL_MAX` on each app process so the sum, plus the worker's
      pool and its advisory-lock connection, stays under Postgres
      `max_connections`. One app and one worker is the shape this stack is
      built for (`packages/database/src/client.ts`)
