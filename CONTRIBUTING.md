# Contributing

Issues and pull requests are welcome, in English or French. Everything
committed — code, comments, documentation, commit messages — is in English.

Accepted contributions are published under the [MIT License](LICENSE). By
opening a pull request you agree that your contribution may be distributed
under that license, and you confirm you have the right to offer it. This
project does not ask contributors to assign copyright.

## Reporting a problem

- A bug or an idea: open an
  [issue](https://github.com/barakanu/mytaximanager/issues/new/choose) with the
  form that fits. For a figure that looks wrong, give the date and the
  motorcycle; never paste a real fleet's books, names or telephone numbers.
- A vulnerability: privately, as [`SECURITY.md`](SECURITY.md) describes.
- Anything else: [`SUPPORT.md`](SUPPORT.md).

## Getting started

Node and pnpm at the versions `mise.toml` names (`mise install` installs
both), and Docker.

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d    # Postgres and the object store
cp .env.example .env
pnpm storage:setup                                # the photographs bucket, once
pnpm db:migrate && pnpm db:seed                   # the schema, then four placeholder accounts
pnpm db:test:setup                                # the test database `pnpm check` runs on
pnpm dev                                          # http://localhost:3010
```

[`README.md`](README.md) explains each step.

## Before you open a pull request

```bash
pnpm check        # lint, format, types, layers, dead code, private data, every test
pnpm check:full   # the same, then the production build and the end-to-end suite
```

`pnpm check` is the gate for every change; run `pnpm check:full` when a user
can see the change. [`docs/testing.md`](docs/testing.md) says which layer
proves a behaviour, and [`docs/architecture.md`](docs/architecture.md) is the
map of the code. The rules that are not negotiable — integer money, an
append-only ledger, fleet isolation, no real personal data in a commit — are
in [`AGENTS.md`](AGENTS.md).

## Conventions

- Keep a change small and about one thing. Branch from `main`:
  `fix/short-name`, `feat/short-name`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org),
  with the scopes `commitlint.config.mjs` lists. A commit hook formats what is
  staged, refuses private data and reads the message.
- A change a user or an operator can notice gets one sentence in
  `CHANGELOG.md` under `[Unreleased]`.
- A new dependency needs the maintainer's agreement first: open an issue.
- Every visible sentence goes through the message catalogues, in French and
  English ([`docs/workflows/i18n-key.md`](docs/workflows/i18n-key.md)). A
  schema change follows
  [`docs/workflows/migration.md`](docs/workflows/migration.md).

## Review

Open the pull request against `main` and fill in its template: what changes,
why, and what you actually ran. CI runs the same checks, the image build and
the security scans; all of them must pass. The maintainer reviews every pull
request, may ask for changes, and merges it once it is green. A pull request
that weakens a security check or removes a test without replacing it will not
be merged.
