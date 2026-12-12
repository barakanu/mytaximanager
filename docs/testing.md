# Testing

How a behaviour is proved in this repository: which layer holds the
assertion, which gate runs it, and which kinds of test deliberately stay out.
How to place a new test is [`workflows/test.md`](workflows/test.md).

## The pyramid

```
                    ┌─────────────┐
                    │  E2E (few)  │  Playwright — strategic journeys
                    └──────┬──────┘
               ┌───────────┴───────────┐
               │   Integration         │  services/tests — real Postgres
               └───────────┬───────────┘
      ┌────────────────────┴────────────────────┐
      │              Unit (many)                │  Vitest — no I/O, or fakes
      └─────────────────────────────────────────┘
```

Prefer the lowest layer that can prove the claim. A domain rule belongs in
`packages/domain`; a write through the books belongs in services integration;
a manager's path from a tap to a posted row belongs in Playwright.

| Layer       | What proves it                                         | Where                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | Pure logic, schemas, formatting, fakes                 | Colocated `*.test.ts` under each package's `src/`; services' Vitest project `unit` (`packages/services/src/**/*.test.ts`); web `node` and `dom` projects (`*.dom.test.ts` mounts under jsdom) |
| Integration | Services against PostgreSQL under the application role | `packages/services/tests/`, mirroring source folders; `guarantees/` for what the database itself refuses                                                                                      |
| End-to-end  | A real browser against the production standalone build | `apps/web/e2e/`, run by `pnpm e2e`                                                                                                                                                            |

Integration and Playwright each clone a test database per worker.
Coverage floors on every Vitest workspace are the regression net: an untested
addition or a dropped branch fails `pnpm check`.

## Functional tests

| Kind                   | In this repository                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit                   | Vitest across the workspaces; domain also runs property tests (`*.property.test.ts`)                                                          |
| Integration            | Services' `integration` project; database guarantees beside the migration that adds them ([`workflows/migration.md`](workflows/migration.md)) |
| Interface / components | Web `*.dom.test.ts` for hooks and mounted components; the rest of the UI is exercised through Playwright                                      |
| End-to-end             | Playwright Chromium; a `phone` project (Pixel 7) for the field journeys that matter on a handset                                              |
| Regression             | The whole gate: `pnpm check` and, before merge into `main`, `pnpm check:full`. Not a suite of its own                                         |
| Smoke                  | Outside this repository (the operator's). Closest in-tree: `e2e/health.spec.ts`                                                               |
| Acceptance (UAT)       | Human, against a deployment. Not automated here                                                                                               |
| Exploratory            | Human. Not automated here                                                                                                                     |

## Non-functional tests

| Kind                               | In this repository                                                                                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accessibility                      | oxlint's `jsx-a11y` rules; `@axe-core/playwright` on strategic journeys; `e2e/touch-targets.spec.ts` (44 px).                                                                  |
| Security                           | `@mtm/platform/security` unit tests and floors; tooling tests that hold compose and Dockerfiles; CodeQL in CI. Not a penetration suite in this tree                            |
| Compatibility                      | Playwright's `phone` project for the daily-entry, offline-queue and week journeys (including a day-old queued entry's notice). Other browsers and OS matrices are not run here |
| Performance / load / stress / soak | Not in this repository. One fleet, few concurrent writers; endurance and capacity belong with the operator until a measured need lands                                         |
| Usability                          | Human. Not automated here                                                                                                                                                      |

## Gates

| Command                        | What runs                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                   | the static steps (including `test:tooling`), then every workspace's Vitest suite with coverage. Needs the development Postgres and `pnpm db:test:setup` |
| `pnpm check:full`              | `check`, then the production build, the photographs bucket, and the Playwright suite                                                                    |
| CI (`ci.yml`)                  | `pnpm check`, then the production build and the Playwright suite in three shards, on `docker-compose.dev.yml`                                           |
| `pnpm check:ops`, `images.yml` | The four images, Trivy on two of them, and the backup and restore drill. CI runs it when what the images are built from changes, and weekly             |

Tooling tests (`scripts/**/*.test.mjs`) hold the gate's own contracts — they
are not application logic. Deploy smoke stays with the operator's runbooks
([`operations.md`](operations.md)).
