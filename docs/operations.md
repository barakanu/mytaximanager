# Operations

What this repository ships for production, and the contract it holds those
pieces to. The operator's runbooks (go-live, the edge, upgrades, backup and
restore, hardening, monitoring) and the production tools live outside this
repository; this page does not repeat them.

## The images

Four images, each a target of the `Dockerfile`:

| Image                   | Target    | What it runs                                                                   |
| ----------------------- | --------- | ------------------------------------------------------------------------------ |
| `mytaximanager-web`     | `runner`  | the Next.js server, as the application role                                    |
| `mytaximanager-worker`  | `worker`  | the scheduled jobs, as the application role                                    |
| `mytaximanager-migrate` | `migrate` | one shot, as the schema owner: migrations, roles, operating terms; owner tools |
| `mytaximanager-backup`  | `backup`  | the nightly encrypted backup, and `docker/restore.sh`                          |

A version tag `vX.Y.Z` runs `.github/workflows/release.yml`: the four images
are built once, in one job on one builder, then each digest is scanned by
Trivy, given an SBOM and a provenance attestation, and only then tagged
`vX.Y.Z`, `vX.Y`, `sha-…` and — unless the tag is a pre-release — `latest` on
`ghcr.io/<owner>/mytaximanager-<image>`. The GitHub Release lists every digest,
so a deployment pins by digest.
`pnpm ops:images` builds the four locally. Third-party images are pinned by tag
and digest where they are named; Dependabot moves the tag and the digest together.

The migrate image's entrypoint, `docker/migrate-entrypoint.sh`, applies the
migrations, provisions the application role (rows only, no DDL), seeds the
fleet's operating terms from the compiled `OPERATION` into a database that has
none — never over the ones it holds, which Settings edits — and grants the
backup role. It also carries three tools run by hand: `reset-password.js`,
`bootstrap-manager.js` and `platform-operator.js`.

## The stack and its environment

`docker-compose.yml` is the production stack: `db`, `storage`, `migrate`, `app`,
`worker`, `backup`, and `restore` (a profile, started only by a restore).
Compose hands each service the variables it reads and nothing else; there is no
`env_file` for the app or the worker. Only `migrate` and `restore` hold the
schema owner's password; the app and the worker get the application role, and
the backup its own read-only `mtm_backup`. Every service drops its
capabilities and runs with `no-new-privileges`; all but the database and the
store have a read-only root. The app
also turns off Next's disk flush of the prerender cache
(`experimental.isrFlushToDisk: false`), so a request never writes under
`.next/server` on that root.

`.env.example` is the contract for the host's `.env`. `assessProductionEnv`
(`@mtm/platform/security/production-env`) judges a production `.env` against it before
anything starts: every required variable present, no local default left in
place. The images refuse to start on what slipped through: another service's
credential in their environment (`MTM_REFUSE_FOREIGN_SECRETS`), the local object
store key or a public origin that is not https
(`MTM_REFUSE_INSECURE_PRODUCTION`), or `COOKIE_SECURE=false`.

## Legal texts are templates

The terms of service (`/terms`) and the privacy notice (`/privacy`) are the
`terms` and `privacy` namespaces of `packages/platform/messages/{fr,en}.json`.
They are templates shipped with the software: they describe what the software
does and the commercial loop below, they name no governing law and no court,
and nobody reviewed them for a particular service or country. Nothing in this
repository is legal advice.

Until the host's `.env` holds `MTM_LEGAL_TEXTS_REVIEWED=1`, both pages open on
a notice that the text is the template shipped with the software and has not
yet been reviewed or adapted for this service. Setting it is the operator's own
statement that it had both texts reviewed and adapted — in the catalogues, in
an image built from them — for its service and the law that applies to it. The
software cannot check that statement and does not try: `1` removes the notice
and changes nothing else. Any other value stops the app and the worker at
start, and `assessProductionEnv` reports an unset one as a warning.

The privacy notice quotes one host setting: `BACKUP_RETENTION_DAYS`, which
compose hands the application as it hands it to the backup service, because
data erased in the application can remain in the backups that long. A value the
backup service would refuse (not a whole number of days, or zero) stops the
app and the worker at start too.

The same holds for what the product lets a fleet do with its drivers. It
records what a driver still owes after a short day and prepares the reminder;
whether and how a fleet may charge a shortfall to a driver depends on the
labour law that applies to that fleet, which the software does not know.

## The edge

The stack publishes no port. The way in is a Traefik edge the host runs for
everything it serves: `app` and `storage` join its network (`EDGE_NETWORK`,
required) and carry their routing as labels. On the files name the routers are
the allowlist — signed `GET`/`HEAD`/`PUT` on object keys and their CORS
preflight — and everything else is a 404; `mtm-files-headers` and
`mtm-files-body` set the files' headers and cap the body.
A host whose proxy is not Traefik publishes the two services with its own
override file and restates those rules by hand (the operations runbook says how).

`APP_DOMAIN` and `FILES_DOMAIN` are two hosts, never a path on one name.
Prefer `{app}-files.{base}` for `FILES_DOMAIN` (and the matching
`STORAGE_PUBLIC_URL`) so a shared `*.{base}` DNS wildcard covers the store and
two applications on one machine never share an ambiguous `files.` host.

`TRUSTED_PROXY_HOPS` (default `1`) is how many proxies append to
`X-Forwarded-For` before a request reaches the app. The sign-in throttle's
per-address ceiling reads the entry that many places from the right, because
everything to its left is whatever the client sent. One matches the Traefik
edge, which drops a stranger's header and writes its own; add one for each
further proxy or CDN that appends. `0` means the app is reached directly, and
only the per-account ceiling applies.

## The bucket

The operator creates the bucket named by `STORAGE_BUCKET` once, before the
first upload. Locally that is `pnpm storage:setup` (idempotent; also run by
`pnpm check:full` before the end-to-end suite). On a host, the same job is the
store's own tools (`rclone mkdir`, the RustFS console, or a signed `PUT` on
the bucket). The application only signs object requests and never creates a
bucket, so until it exists every upload is refused by the store.

## Commercial loop (SaaS)

Self-serve signup opens a fleet on a thirty-day trial. After the trial (or
when its paid period lapses), writing stops and reading stays. A manager
declares a payment from the billing page; the platform's operator confirms it
in the console at `/admin`, which opens writing for the days paid — from the
end of the trial or of the previous period, so paying early costs nothing —
and numbers a receipt the fleet prints from the same page. There is no card
processor: mobile money, bank transfer and cash are recorded alike.

The first operator is named once, as the schema owner:

```bash
pnpm operator:grant <username-or-email>
```

On a deployment: `docker compose run --rm migrate node platform-operator.js grant <username-or-email>`
(`list` and `revoke` too). The account signs in like any other, then opens
`/admin` (Settings shows the way in to an operator). From there an operator
names or removes the others under **Platform**; the last active one cannot be
removed, so the tool is needed again only if the console cannot be reached.

The console's **Accounts** reach any account whichever fleet holds it: a
password link by mail, a temporary password, the sign-in block lifted, every
session closed (its passkeys too, for a lost telephone). Each act asks for a
reason and lands on the account's trail with no fleet; **Security** lists the
accounts a sign-in block holds, the trail of acts on access across fleets, and
the MFA policy (every account, or managers only). **Platform** reads the release, the
database and its migrations, the scheduled jobs and the last backup — the
backup service copies its heartbeat into the `mtm_backup_status` volume, which
the application mounts read-only — and sends the operator a test mail.

**Details** (`/admin/profile`) holds what every fleet reads of the platform,
each field optional and changed with the operator's password confirmed again:
the mobile-money accounts and the bank account shown on `/billing`, any other
payment instructions, the support address and WhatsApp number (help page,
billing, forgotten password), the address told about new fleets and declared
payments, and the seller printed on the terms, the privacy notice and every
invoice — name, address, address to write to, legal form, registration
numbers and the VAT regime. **Today** lists whatever is still missing before a
first sale. None of it is a host setting.

The small print under an invoice's totals follows that seller
(`packages/domain/src/invoice-mentions.ts`). A seller whose registration number
is a SIRET, or whose VAT number is a French one, gets the French mentions: the
VAT clause of its regime, no discount for early payment, late-payment
penalties and the fixed recovery fee. Every other seller gets one neutral line
saying whether the totals hold VAT, and no statute is cited. The software
knows no other country's mentions: which ones an operator's own law asks for
is the operator's to check, and to add to its build if they differ.
Each fleet's billing address is set in the app under **Settings → Fleet**, and
prints as the buyer on paid invoices; voiding a confirmed invoice issues a
credit note (`AVO-YYYY-NNNN`).

The operator's week, from the console:

1. **Payments to confirm** — match each to the money that arrived (the fleet's
   reference and the payer's transaction reference are on the row), then
   confirm it with the amount and months that arrived, or mark it not found
   with a reason the managers read.
2. **Money that arrived undeclared** — open the fleet and record it.
3. **Trials and periods ending within a week** — the managers are nudged by
   push and mail three days before a trial ends and seven before a paid period
   does, on the last day, and three and ten days after writing closed; a call
   on the contact telephone (WhatsApp link on the fleet's page) is the
   operator's to make.
4. **A trial that needs more time** — extend it from the fleet's page.

Every act lands on the fleet's trail with the operator as actor. Mail needs
SMTP; without it, nothing is sent and the console still shows everything.

The steps of a go-live are the operator's go-live runbook's. What the software
itself needs before a first customer is on this page and in `.env.example`:
the bucket, one operator granted, **Details** filled in until **Today** lists
nothing missing, SMTP for mail (welcome, password links, receipts, operator
notices), VAPID keys for push reminders, `MTM_SECURITY_CONTACT` for
`/.well-known/security.txt` (the process refuses a placeholder),
`MTM_LEGAL_TEXTS_REVIEWED=1` once the terms and the privacy notice have been
reviewed and adapted ([above](#legal-texts-are-templates)), and the two
dead-man URLs `WORKER_HEALTHCHECK_URL` and `BACKUP_HEALTHCHECK_URL`. A store
that can mint a user should also set `STORAGE_BACKUP_ACCESS_KEY` and
`STORAGE_BACKUP_SECRET_KEY` so the nightly backup does not hold the root key.

## Human checklist still outside the repo

What this repository cannot finish alone — ask a person before each:

| Step                                                                                                                                                                                                               | Why it stays human                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Fill in the console's **Details** in production                                                                                                                                                                    | Real accounts and telephone numbers                                                                      |
| Have the terms, the privacy notice, the [record of processing](security/record-of-processing.md) and the [DPA outline](security/dpa-outline.md) read by counsel and adapted, then set `MTM_LEGAL_TEXTS_REVIEWED=1` | Legal advice is not code; drafts live under `docs/security/` ([posture](security/compliance-posture.md)) |
| Configure SMTP (and VAPID) on the host                                                                                                                                                                             | Secrets and deliverability                                                                               |
| Deploy / migrate the production database                                                                                                                                                                           | Host go-ahead required                                                                                   |
| Grant the first operator on the host                                                                                                                                                                               | The schema owner's credential                                                                            |

## The first manager, and a locked-out one

A fresh database has no account. New fleets arrive by `/signup`. Bootstrap
remains for a locked-out single-fleet recovery from the migrate image:

```bash
docker compose run --rm migrate node bootstrap-manager.js \
  --name "Ada Lovelace" --username ada --locale fr
docker compose run --rm migrate node reset-password.js <username-or-email>
```

Locally, the same tools are `pnpm account:bootstrap` and
`pnpm account:reset-password`. `--locale` is required when the database ships
more than one language. Both print a temporary password once, valid for 72
hours, and record the act in the audit trail with no actor. Bootstrap refuses
when any account exists; reset refuses an unknown or erased account. Any other
account's password is reset by a manager from **Settings → Accounts**, or by
a platform operator from the console's **Accounts**.

## Backups

The `backup` service writes a nightly `pg_dump` and a copy of every object the
bucket gained to `./backups` (`BACKUP_DIR`), each streamed into
[age](https://age-encryption.org) for `AGE_PUBLIC_KEY`, so nothing readable
reaches the disk. With `backup.env` (template `backup.env.example`) the tree is
also copied off-site to an rclone remote. `docker/restore.sh --identity <file>
[--from-remote]` restores into an empty stack, and
`docker compose run --rm backup once` takes one backup by hand (its exit status
is the verdict). `pnpm ops:backup-drill` backs up a throwaway stack, destroys
it and restores it; `docker/verify-backup-identity.sh` asks a running stack
whether an archived identity still opens what it writes.

## A new PostgreSQL major

The database volume, `mtm_pgdata`, is mounted at `/var/lib/postgresql`, where
the image keeps each major's cluster in a directory of its own. A release that
names a new major, deployed over the previous one's volume, stops at `db`:
PostgreSQL exits and says why, and `migrate`, `app`, `worker` and `backup`
never start. The books are untouched, and the previous release still starts on
them. The way across is the stack's own backup and restore, with the volume
copied aside first; the runbook is
[`postgres-major-upgrade.md`](postgres-major-upgrade.md), and
`pnpm ops:pg-major-rehearsal --from <release>` rehearses it on a throwaway
stack. `docker/database-snapshot.sh` writes what is compared before and after:
one line per table, column, constraint, index, trigger, function, grant and
role, with nothing readable in it.

## Query statistics

The stack's Postgres preloads `pg_stat_statements`, but nothing in this
repository creates the extension (a property of the server, not of a role). To
read query statistics, run `CREATE EXTENSION pg_stat_statements` once, as the
owner.
