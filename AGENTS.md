# Agent instructions

How to work in this repository.

## Overview

A SaaS cash ledger for motorcycle-taxi fleets: daily takings, expenses,
capital, debts and profitability, recorded from a phone that is often offline.
One deployment serves many fleets; each fleet's books are isolated by
`fleetId` and Postgres row-level security.

- **Stack**: TypeScript, Next.js, React, PostgreSQL, Prisma, Zod. pnpm
  workspaces. Map of the code: [`docs/architecture.md`](docs/architecture.md).
  How behaviour is proved: [`docs/testing.md`](docs/testing.md).

## Commands

From the repository root. Finished change gate: `pnpm check`.

- **Check**: `pnpm check`
- **Full check** (production build + e2e): `pnpm check:full`
- **Typecheck / lint / test / format**: `pnpm typecheck`, `pnpm lint`,
  `pnpm test`, `pnpm format`

`pnpm check` needs development Postgres and a test database
(`pnpm db:test:setup`). `pnpm check:full` also needs the object-store bucket
(`pnpm storage:setup`, after `docker compose -f docker-compose.dev.yml up -d`).

## Layout

- `packages/domain/` — rules with no I/O, and pure offline-queue decisions.
  Input schemas: `@mtm/domain/validation`. Offline: `@mtm/domain/offline/*`.
- `packages/platform/` — security, i18n, observability, storage (import by facet).
- `packages/services/` — reads and writes the books. Tests under
  `packages/services/tests/`.
- `packages/database/` — schema, migrations, seed.
- `apps/web/` — routes in `src/app/`, feature UI in `src/features/`.
- `apps/worker/` — scheduled work.

Layers and allowed imports (including platform facets) live in
`scripts/lint-rules/layers.mjs` (oxlint + `pnpm check:layers`).

## Hard rules

- Money is integer minor units, never a float.
- The ledger is append-only (database-enforced). A correction voids, then posts
  a successor. Ledger inserts go through `postLedgerLines` only.
- A service actor is `{ id, fleetId, role }` from the session's active
  membership. Writers refuse the wrong role and stay inside that fleet.
- Field writes carry a `clientMutationId` unique per fleet. Nothing is recorded
  ahead of the fleet's own calendar.
- The application role has no DDL; tests run under it. RLS holds `fleetId`
  even when a query forgets the filter.
- Layers: `domain` → `services` → apps. Web and worker never import
  `@mtm/database` or `@mtm/platform/storage` directly (storage is a platform facet).
- Seed and test identities are placeholders. `pnpm check:private-data` refuses
  real addresses, phones, transfer refs, secrets, dumps and backups. Shipped
  source names no customer's host, business, city or personal identifier.

## How to keep it simple

1. **One way per job.** Errors through `AppError` / `describeFailure` at the UI
   boundary; writers take an `Actor` in services; money and ledger rules above.
2. **Delete before you abstract.** A second copy may stay until a third appears.
3. **No new dependency** without an explicit human go-ahead.
4. **Do not weaken security or tests.** Role gates, ledger triggers, cookie/CSP
   /egress and the private-data scan stay. Retarget tests when removing
   an API; do not drop coverage.
5. **Explain why in place.** A decision that is not obvious from the code is a
   comment beside it, not a separate record.
6. **Work through pull requests.** Short-lived branch, Conventional Commits,
   `pnpm check` before pushing, merge when CI is green.

`pnpm check` also runs dead code (knip), layers (dependency-cruiser), table
privileges, image dependencies, the compose and Dockerfile hardening tests and
the private-data scan; CI adds gitleaks,
Semgrep and `pnpm audit`.

## Procedures

- Schema change: [`docs/workflows/migration.md`](docs/workflows/migration.md)
- Message key: [`docs/workflows/i18n-key.md`](docs/workflows/i18n-key.md)
- Test: [`docs/workflows/test.md`](docs/workflows/test.md)
