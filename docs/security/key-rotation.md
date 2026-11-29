# Key and credential rotation

What can be proved in this repository, and what an operator does outside it.

## In-repo (tested)

| Secret             | How rotation is proved                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| Account password   | Changing it closes every session (`changePassword` → sessions purged). Sign-in with the old digest is refused. |
| Temporary password | Expiry and one-time use: `@mtm/platform/security` temporary-password suite.                                    |
| Session token      | Opaque; `closeSession` / `closeAllSessions` invalidate the row. Cookie is deleted.                             |
| MFA-pending cookie | Five-minute lifetime; purge job and resolve-on-expiry.                                                         |
| WebAuthn challenge | Five-minute lifetime; single-use `takeChallenge`.                                                              |

## Operator (outside this repository)

What the stack does when each secret changes. The steps around it are the
operator's own runbook's.

### age backup identity

`AGE_PUBLIC_KEY`, which `docker-compose.yml` hands to the backup service, takes
one or more recipients separated by spaces or commas, so the new one can be
listed beside the old. On its next run the backup service re-encrypts every
object in the bucket to the recipients it now has (`backup.objects.rekeyed` in
its log) and, when `BACKUP_REMOTE` is set, copies every object off-site again
(`backup.offsite.rekeyed`). Taking the old recipient out of the list later is
another change, and re-encrypts the objects once more.

Nothing rewrites a dump, nor an erased object already set aside under
`objects-removed/`. Keep the old identity until each of those written before
the change has been pruned, in `BACKUP_DIR` and off-site alike: a dump once it
is older than `BACKUP_RETENTION_DAYS` and no longer among the `BACKUP_KEEP_MIN`
newest, a set-aside day once it is older than `BACKUP_RETENTION_DAYS`. Until
then `docker/restore.sh` and `docker/verify-backup-identity.sh` take both
identities (`--identity` once for each).

### PostgreSQL role passwords

`migrate` sets the passwords of `mtm_app` and `mtm_backup` on every run, from
`POSTGRES_APP_PASSWORD` and `POSTGRES_BACKUP_PASSWORD` (`ALTER ROLE … PASSWORD`
in `packages/database/src/owner/`). A new value in the environment takes effect
when the stack is brought up again: `app`, `worker` and `backup` wait for
`migrate` to finish.

`POSTGRES_PASSWORD`, the schema owner `mtm`'s, is not set that way. The `db`
image reads it only when it creates the cluster, and the database keeps the
password it already has: a new value in the environment alone leaves `migrate`
and `restore` unable to sign in, and nothing that waits on `migrate` starts.
Change it in the database first, as the owner (`ALTER ROLE mtm PASSWORD '…'`,
for instance through `docker compose exec db psql -U mtm -d mytaximanager`),
then in the environment, then bring the stack up again.

### Object store key

The store starts with one root credential (`STORAGE_ACCESS_KEY` /
`STORAGE_SECRET_KEY`), handed to the store itself and to `app`, `worker` and
`restore`. RustFS 1.0 cannot mint a scoped user from this repository. When the
store can, `STORAGE_BACKUP_ACCESS_KEY` and `STORAGE_BACKUP_SECRET_KEY` are a
second principal — list and get on the bucket, nothing else — and only the
nightly backup service receives them. Restore keeps the root key, because
putting objects back is a write. A new root key still reaches the store, the
app, the worker and restore together, and a link already signed with the old
one stops working. How the store takes a new root key over the data it holds
is the store's own behaviour and is not proved here.

### Other secrets

| Secret                 | Action                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VAPID keys             | New pair invalidates every push subscription; clients re-subscribe on next visit.                                                                                                                                                                                                                                                              |
| Session cookie signing | No HMAC secret: a session is an opaque token whose digest is a row in `sessions`. Rotating DB credentials closes none. A session ends when its row is deleted: `closeAllSessions` (Settings), and `closeAccountChannels` on a password change, reset or temporary password, a deactivation, an erasure, or the console's `closeAccountAccess`. |

A rotation that cannot be rehearsed here is listed in
`a-faire-par-un-humain.md`.
