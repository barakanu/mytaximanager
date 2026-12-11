# Architecture

The map of the code as it is: which package holds what, what each may import,
and the entry points other packages reach it by. How to run and
check the code is in the [README](../README.md); how to work here is
[`AGENTS.md`](../AGENTS.md).

## Layers

```
domain   → (nothing internal)
platform → domain
database → domain, platform (security facet)
services → domain, database, platform
worker   → domain, services, platform (observability facet)
web      → domain, services, platform (i18n, observability facets)
```

The table is `scripts/lint-rules/layers.mjs`. `oxlint.config.ts` generates one
`no-restricted-imports` override per workspace from it, and dependency-cruiser
(`pnpm check:layers`) refuses the same edges through resolved files, so a
relative path into another package or a type-only import counts too. No edge
is pending. `@mtm/platform` holds four facets (`security`, `i18n`,
`observability`, `storage`); apps and `database` may import the package but
only the facets their row names — web and worker never reach the object store
or security primitives (those go through `@mtm/services`). `database →
platform/security` is allowed because the schema owner's tools (bootstrap,
break-glass, seed) write a password digest.

Beyond the table: the domain imports no Node built-in, Dexie or Prisma; no
library package imports React or Next; nothing that serves a request or runs a
job imports `@mtm/database/owner`.

## Packages

| Workspace           | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/domain`   | Rules with no I/O, and the offline queue's pure decisions under `offline/` (outcomes, backoff, ownership, drain, connectivity). `money/` (integer minor units, `assertAmount`, formatting, input, the peg, ratios), `calendar/` (`BusinessDay`, `civilTimeOf` and its inverse `zonedInstant`, day arithmetic), `validation/` (the input schemas, one module per feature), `fleet.ts` (`isOwnedOn`, `isInService`), `expectation.ts` (what a motorcycle owes on a day), `retention.ts` (an advance carved out of the takings), `expense-credit.ts` (a cost that is owed, not paid), `arrears.ts` (a short day's gap the driver still owes), `takings-cost.ts` (a cost paid out of the takings before handover), `fleet-settings.ts` and `stored-terms.ts` (what Settings edits), `owed-days.ts` (days still to record from the first day of activity), `sync.ts` (the offline queue's wire protocol), `attachments.ts` (what an attachment may be) and `image-metadata.ts` (a photograph's metadata taken out, its picture left as sent), `errors.ts` (`DomainRefusal`, `AppError` and its factories), `operation.ts` (the fleet's terms, with worked examples in `operating-terms.ts`), `ledger.ts` (ledger drafts), `credentials.ts` (every credential's length and lifetime, written once), `as-it-stood.ts` (how a record stood at the end of a day), and one module per remaining concept: revenue, debt, papers, driver-papers, tasks, logbook, performance, profitability, coverage, CSV. |
| `packages/platform` | Shared adapters, imported by facet: `security/` (secret digests, throttle, tokens, start-up refusals), `i18n/` (catalogues in `messages/{fr,en}.json`, `MessageKey`, formats), `observability/` (`log`, `captureException`, `trackEvent`), `storage/` (object store over the S3 API).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/services` | Everything that reads or writes the books; every writer takes an `Actor` and refuses the wrong role itself. `documents/` (the money documents, a cash count included, one write body each; `expense-credit.ts` the unpaid half of a cost; `lineage.ts` voids, corrects and restores), `ledger/` (`write-path.ts`: `recordOnce`, `postLedgerLines`, `reverseEntriesOf`; `closing.ts`: `postingFor` and closing; balances, journal, movements), `audit/` (events, history, `revertChange`), `evidence/` (upload tickets, confirmation, access, attachment records, the object-deletion outbox), `fleet/`, `reporting/` (with `export/`), `identity/`, `notifications/`, `shared/` (actor, activity-start, day window, failures, fleet-settings, keyset, locks, mutation-ids, page, terms), `environment.ts` (process env façade), `ops/` (health), `sync/` (`applySyncBatch`). Tests are under `tests/`, one folder per source folder, plus `guarantees/` for what the database itself refuses and `support/` for the fixtures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `packages/database` | `prisma/` (the schema, the baseline migration and those after it, the seed and its placeholder accounts), `src/` (`prisma`, the advisory lock, `refusals.ts` which reads a database refusal, `in-turn.ts` which sends a transaction's statements one at a time), `src/owner/` (the schema owner's tools behind `@mtm/database/owner`), `scripts/` (provision, terms, test database, truncate, break-glass, bootstrap).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `packages/tsconfig` | The shared compiler settings: `base`, `library`, `nextjs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web`          | `src/app/` routes only (pages, layouts, `actions/` including `declarations.ts` for stand-downs and suspensions, `api/`); `src/features/<context>/` every component with a name of its own (accounts, audit, auth, capital, cashbook, dashboard, debts, documents, drivers, expenses, fleet, identity, ledger, logbook, offline, records (the one page every money record is drawn by, with a kind descriptor each; the routes sit under the `(records)` route group, an expense's and a debt's beside their own list), reporting, settings, statement, tasks, today, week); `src/components/{ui,chart,navigation,theme,layout,domain}` what is shared; `src/lib/` presentation glue (every href is built in `routes.ts`, the URL is read in `search-params.ts`), and `src/lib/offline/` the Dexie queue and its hooks; `src/i18n/` the request's locale and the catalogue namespaces a client component receives; `e2e/` the Playwright suite.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/worker`       | `main.ts` wires the jobs; `worker.ts` starts and stops; `schedule.ts`, `runner.ts`, `leadership.ts`, `liveness.ts`, and `healthcheck.ts` for the image.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Outside the workspaces: `scripts/` (the checks `pnpm check` runs and their tests;
the lint rules and the layer table under `lint-rules/`), `docker/` (the migrate and backup entrypoints,
restore and the two drills, the database snapshot), `Dockerfile` and the two compose
files; what they ship is [`operations.md`](operations.md).

## Entry points

A workspace is imported by its name, and by these subpaths only:

| Entry point                                                                 | For                                                                                                                                             |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mtm/domain/{sync,attachments,business-day,validation,errors}`             | the parts of the domain a client bundle or a small package loads without the rest                                                               |
| `@mtm/domain/offline/<module>`                                              | one pure offline-queue decision per subpath                                                                                                     |
| `@mtm/services/environment`                                                 | what the processes read from their environment: the start-up refusals (`refuseUnsafeStart`), the cookie rule, the storage origin the CSP allows |
| `@mtm/services/job-outcome`                                                 | `DeliveryIncompleteError`, which the worker's runner reads without the database                                                                 |
| `@mtm/database/owner`                                                       | the schema owner's tools: fixtures, maintenance scripts, break-glass                                                                            |
| `@mtm/platform/security/{cookie-security,production-env}`                   | the one cookie rule; the production `.env` contract, read by path as well                                                                       |
| `@mtm/platform/i18n`, `@mtm/platform/i18n/messages/*`, `…/error-boundary/*` | the catalogues, and the copy an error boundary needs without the rest                                                                           |
| `@mtm/platform/observability`, `…/node`, `…/testing`                        | JSON logs; `initObservability`; the captured log for tests                                                                                      |
| `@mtm/platform/storage`, `…/settings`, `…/testing`                          | the object store; where the store is (for `@mtm/services/environment`); the fake store for tests                                                |
| `@mtm/domain/testing`                                                       | photographs with where they were taken inside, built byte by byte, for tests                                                                    |

## The write path

```
screen / offline queue / worker
        │
        ▼
  packages/services   documents/<kind>: one write body per document
        │             ledger/write-path.ts: recordOnce (replay on clientMutationId,
        │               then the future-day refusal, then the write), postLedgerLines
        │               (postingFor dates each line: a closed day posts on the first
        │               open one, the day it is about in occurredOn)
        │             documents/lineage.ts: voidDocument, reversals through
        │               reverseEntriesOf, successors under the same lineage
        │
        ├─► packages/domain     drafts and checks
        └─► packages/database   the application role; the database refuses the rest
```

## Compatibility

Three shapes an older release wrote, still read, and not written again:

- `LEGACY_FLEET_ID` in [`packages/domain/src/billing.ts`](../packages/domain/src/billing.ts) is the placeholder fleet the seed, the demo and the end-to-end workers still open. A deploy never rewrites a fleet's stored terms onto it.
- [`packages/services/tests/reporting/export-fixture.ts`](../packages/services/tests/reporting/export-fixture.ts) (`seedLegacyAdvance`, `seedLegacyExpense`, `seedLegacyTakings`) inserts rows the services now refuse, so an export of books carried across still has something to read.
- `LEGACY_MINTED_KEY` in [`packages/platform/src/storage/object-key.ts`](../packages/platform/src/storage/object-key.ts) recognises photograph keys minted before they were prefixed with the fleet id. Downloads and day recovery still accept them.

The offline forms prepare a payload and then the domain schema parses it (`queuedOperationSchema` in `entries.test.ts` and `corrections.test.ts`). A new field is refused by both, or by neither.

## Working agreement

How to work in this repository is [`AGENTS.md`](../AGENTS.md). Schema changes,
message keys and tests follow [`workflows/`](workflows/) when useful. Which
layer a claim belongs on is [`testing.md`](testing.md). The gate is
`pnpm check` and `pnpm check:full` before a merge into `main`;
commit hooks format staged files, refuse private data and check the commit
message; no hook runs on a push.
