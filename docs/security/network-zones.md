# Network zones

## Compose networks

| Network                     | Who joins                                            | Purpose                           |
| --------------------------- | ---------------------------------------------------- | --------------------------------- |
| `default` (compose project) | postgres, object store, migrate, web, worker, backup | Internal service DNS; unpublished |
| `edge` (external)           | web, object store (public name)                      | Shared Traefik edge on the host   |

Nothing in this stack mounts the Docker socket. The edge's socket proxy, when
used, lives with the edge on the host — not in this repository.

## Container hardening (production compose)

Proved by tooling tests under `scripts/**/*.test.mjs` against
`docker-compose.yml`:

- `no-new-privileges=true` and `cap_drop: [ALL]` (capabilities re-added only
  where a service needs them)
- `read_only: true` root filesystem on app, worker, migrate, backup and store
  where applicable, with explicit tmpfs/volumes for writable paths
- Non-root users in Dockerfiles

## Database roles

- `mtm_app` — DML only; no DDL, no TRIGGER, no TRUNCATE on money tables
- Owner / admin URL — migrations only
- `mtm_backup` — read for dumps

Negative proofs: `packages/services/tests/least-privilege.test.ts`,
`grants-and-roles.test.ts`, `backup-role.test.ts`, and
`pnpm check:table-privileges`.
