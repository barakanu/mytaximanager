# MyTaxiManager

A SaaS cash ledger for motorcycle-taxi fleets: daily takings, expenses, capital,
debts and profitability, recorded from a phone that is often offline.

One deployment serves many fleets. Each fleet's books are isolated by `fleetId`
and Postgres row-level security.
Signup starts a thirty-day trial; writing continues once a payment — mobile
money, bank transfer or cash — is confirmed in the operator's console, and
every confirmed payment has a receipt.

**Status: pre-1.0.** The version is `0.x`: a minor release may change the
schema, the environment contract or the interface, and
[`CHANGELOG.md`](CHANGELOG.md) says what each one changed. `main` and the
latest tagged release are the supported versions.

## What it does

- **The day's takings**, one tap for a full day and a reason for anything less,
  for today or any past day. A cost the driver paid before handing the rest
  over is part of what the day earned; the drawer holds the notes. Entries
  are kept on the device and sent when the network returns; each carries an
  identifier that makes a replay a no-op.
- **Costs, capital, debts and repayments**, each with its receipt photographed
  where it happened. A cost paid later is recorded on credit: it counts that
  day, a supplier debt is opened, and cash leaves when the debt is paid. Money
  borrowed arrives in an account and is owed back, without counting as a
  partner's capital. The phone uploads straight to object storage on a signed
  URL; the application never relays the bytes.
- **A count of the cash**: what was in the drawer against what the books said,
  the gap posted with the count so the two agree, or nothing posted when they
  already did.
- **A cash book** in two accounts, append-only in the database. Correcting money
  is an edit on screen; underneath, the document is voided — the reversal dated
  the day of the correction — and a successor is posted under the same lineage,
  so a balance already reported never moves.
- **Reports** for any period in the URL: takings against the target, adjusted
  for deliberate stand-downs; profitability and payback per motorcycle; how
  complete the record is. **Exports** as CSV, every amount as stored integer
  units and as an exact decimal.
- **Three roles**: the manager records the fleet; partners read everything and
  record their own capital; a managing partner does both.
- **Installed on a phone**, unlocked with a short code on a device that has
  already proved it knows the password.
- **Sold as a service**: a public site with the plans and the help, a
  thirty-day trial, payments declared by mobile money or transfer and
  confirmed by the platform's operator in a console, a numbered receipt for
  each, partners invited by a link, and a forgotten password recovered by mail.

## Run it locally

Node 26.13.0 and pnpm 12.16.1 (`mise install` reads `mise.toml`; the images pin their own Node release in the `Dockerfile`), and Docker. The end-to-end suite needs Chromium once (`pnpm e2e:install`).

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d    # Postgres 18 and RustFS
cp .env.example .env
pnpm storage:setup                                # create the photographs bucket, once per store
pnpm db:migrate                                   # migrate as the owner, generate the client, provision the roles and the terms
pnpm db:seed                                      # four placeholder accounts, on the provisioned database
pnpm dev                                          # http://localhost:3010
```

`pnpm storage:setup` creates the bucket named by `STORAGE_BUCKET`, once per
store: the application signs uploads into a bucket but never creates one. The
same step runs ahead of the end-to-end suite in `pnpm check:full`. `pnpm db:demo`
then adds nine months of invented history (a fleet growing from one motorcycle
to six) to empty books, replayed from `packages/services/scripts/demo/history.json`.
That file is the output of a seeded generator beside it (`generate-history.ts`,
rerun with `pnpm --filter @mtm/services run demo:history`), and a test holds
the committed file to it: no figure in it comes from anybody's books.

Seed accounts, password `SEED_PASSWORD` (default `changeme-local-only`):
`lovelace` (manager), `curie` (managing partner), `hopper` and `noether`
(partners). They are placeholders named after scientists, in
`packages/database/prisma/accounts.ts`.

Postgres listens on `localhost:5434`, RustFS on `9010` (S3 API) and `9011`
(console), each on the loopback and each movable (`MTM_DB_PORT`,
`MTM_STORAGE_PORT`, `MTM_STORAGE_CONSOLE_PORT`). The app connects as `mtm_app`,
which may read and write rows and nothing else: every guarantee of the books is
a trigger or a constraint a table's owner could switch off, so the app owns no
table, and the tests run under the same role.

A development database created under PostgreSQL 17 does not open under 18:
the container says so and stops. Drop it or carry it across
([`docs/postgres-major-upgrade.md`](docs/postgres-major-upgrade.md), "A
development database").

To reach the development server by a name behind a TLS proxy, set `APP_URL`
and `STORAGE_PUBLIC_URL` to two names in `.env` (the store needs its own, since
upload links are signed for their host; prefer `{app}-files.{base}` so a shared
apex wildcard covers it) and restart the compose stack, which reads `APP_URL`
for the store's CORS.

## Open a fleet, and sell it

Self-serve signup (`/signup`) opens a fleet on a thirty-day trial, with the
example week and a daily target the manager sets at the first step of getting
started. Provisioning still seeds the legacy example fleet from
`packages/domain/src/operation.ts` for local demos; a deploy never rewrites a
fleet's stored terms. Worked examples are in
`packages/domain/src/operating-terms.ts`.

The price follows the number of motorcycles in service (`PLANS` in
`packages/domain/src/pricing.ts`, in CFA francs; a year costs ten months).
A manager declares a payment from **Settings → Subscription**, quoting the
fleet's reference (`MT-` and six characters); the platform's operator confirms
it in the console at `/admin`, which opens writing for the days paid and
numbers the receipt. Name who may open the console once, as the schema owner:

```bash
pnpm operator:grant <username-or-email>   # pnpm operator:list, pnpm operator:revoke
```

The console also records money that arrived undeclared, rejects a payment that
never came, voids one confirmed by mistake, extends a trial, and suspends or
reopens writing. It brings a locked-out account back whichever fleet holds it,
keeps a security trail across fleets, reads the platform's state and names
the other operators. How fleets pay, whom they reach and who sells are written
in the console too (**Details**, `/admin/profile`), which says what is still
missing before a first sale; what the operator does each week is in
[`docs/operations.md`](docs/operations.md).

Amounts are whole minor units of the operating currency; screens show major
units. Every visible sentence is in `packages/platform/messages/{fr,en}.json`
(`pnpm i18n:add` writes a key to both); a language is a catalogue and a row in
`locales`.

## Checks

```bash
pnpm check        # lint, format, types, layers, dead code, private data, then every workspace's tests with coverage
pnpm check:full   # check, then the production build and the Playwright suite
pnpm check:ops    # the four images built, and the backup and restore drill
pnpm ops:pg-major-rehearsal --from <the release you run>   # the move to the next PostgreSQL major, on a throwaway stack
```

`pnpm check` needs the development Postgres and a test database of its own:
`pnpm db:test:setup` creates it and writes its two URLs into `.env`. The
integration and end-to-end suites clone that database once per worker so they
can use every core; `MTM_TEST_WORKERS` pins the count. CI runs `pnpm check`
and the end-to-end suite on the same `docker-compose.dev.yml` services,
prepared the same way (`.github/workflows/ci.yml`).

A commit formats what is staged, refuses private data and reads the message;
a push runs nothing. CI also runs gitleaks, Semgrep and `pnpm audit`
(`.github/workflows/security.yml`). Work lands through a pull request merged on
green CI.

## Platforms and known limits

- **Server.** The four images of the `Dockerfile`, which a release builds for
  `linux/amd64`, with PostgreSQL 18 and an S3-compatible object store (RustFS in this
  repository's compose files), behind a TLS proxy. The stack is built for one
  application container and one worker.
- **Development.** macOS or Linux, with Docker. The scripts are POSIX shell;
  Windows is untried.
- **Browsers.** The end-to-end suite runs on Chromium, as a desktop and as a
  phone. Other browsers are not tested automatically.
- **Languages.** French and English.
- **Payments.** There is no card processor: a payment is declared by the fleet
  and confirmed by hand in the operator's console. The plans are priced in CFA
  francs in the code (`PLANS`).
- **Legal texts.** The terms of service and the privacy notice the application
  serves (`/terms`, `/privacy`) are templates: they describe what the software
  does, and nobody reviewed them for a particular service or country. A
  deployment shows them under a notice saying so until its operator sets
  `MTM_LEGAL_TEXTS_REVIEWED=1`, its own word that it had them reviewed and
  adapted ([`docs/operations.md`](docs/operations.md#legal-texts-are-templates)).
  Nothing in this repository is legal advice.
- **Running it for others.** The operator's runbooks (go-live, the edge,
  upgrades, monitoring) are not in this repository;
  [`docs/operations.md`](docs/operations.md) holds the contract the images
  keep, and [`docs/security/human-actions.md`](docs/security/human-actions.md)
  what is left to a person.

## Help, bugs and contributions

- A bug or a question: open an
  [issue](https://github.com/barakanu/mytaximanager/issues/new/choose);
  [`SUPPORT.md`](SUPPORT.md) says what to expect.
- A vulnerability: privately, as [`SECURITY.md`](SECURITY.md) describes, never
  in a public issue.
- A change: [`CONTRIBUTING.md`](CONTRIBUTING.md), under the
  [code of conduct](CODE_OF_CONDUCT.md).

## Rules of the road

- Money is integer minor units, never a float.
- The ledger is append-only, enforced by the database; a correction voids and
  posts a successor.
- A service actor is `{ id, fleetId, role }` from the session's active membership.
- Field writes carry a `clientMutationId`; nothing is recorded ahead of the
  fleet's own calendar.
- The application role has no DDL, and the tests run under it. RLS holds
  `fleetId` even when a query forgets the filter.
- Layers run `domain ← services ← apps`; web and worker never import the
  database or the object store (`scripts/lint-rules/layers.mjs`).
- Seed and test identities are placeholders. `pnpm check:private-data` holds
  no list of names: it refuses real addresses and telephone numbers, transfer
  references, age secret keys and conflict markers in what is committed, and
  `.env` files, chat exports, dumps, backups and unreadable binaries outright.

## License

Copyright (c) 2026 Issa Sanogo.

MyTaxiManager is free software under the [MIT License](LICENSE). Third-party
components keep their own licenses:
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) says which, and where their
texts are in an install and in the images.

It stands on [Next.js](https://nextjs.org) and [React](https://react.dev),
[PostgreSQL](https://www.postgresql.org) through [Prisma](https://www.prisma.io),
[Zod](https://zod.dev), [next-intl](https://next-intl.dev),
[Dexie](https://dexie.org) for the offline queue,
[SimpleWebAuthn](https://simplewebauthn.dev) and
[hash-wasm](https://github.com/Daninet/hash-wasm) for sign-in,
[Lucide](https://lucide.dev) icons and the [Inter](https://rsms.me/inter/)
typeface. Thank you to the people who maintain them.

Third-party names in this repository — motorcycle makes and models,
mobile-money operators, WhatsApp, GitHub and the software above — are used only
to say what the software works with or is built from. They are the trademarks
of their respective owners; this project is not affiliated with, sponsored by
or endorsed by any of them.

The footer of every screen links to the source of the build it serves: this
repository's tree at that commit, or the repository a GitHub Actions build ran
in. A deployment that runs modified code sets `MTM_SOURCE_URL` (an `https:` URL)
when it builds, so its users are pointed at the code they are actually using.

## Read on

- [`AGENTS.md`](AGENTS.md) — the working agreement: how to work in this repository.
- [`docs/architecture.md`](docs/architecture.md) — the map of the code: packages, layers, entry points.
- [`docs/testing.md`](docs/testing.md) — which layer proves a behaviour, and what the gates run.
- [`docs/operations.md`](docs/operations.md) — what ships for production: images, environment, edge, backups.
- [`docs/postgres-major-upgrade.md`](docs/postgres-major-upgrade.md) — moving the stack to a new PostgreSQL major, once per major.
- [`SECURITY.md`](SECURITY.md) — reporting a vulnerability, and what matters most here.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SUPPORT.md`](SUPPORT.md) — proposing a change, and asking for help.
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) — the licences of what this is built from.
- [`CHANGELOG.md`](CHANGELOG.md) — what each release changed.
