# Backups, immutability and restore proof

## What the product does

- Nightly dump encrypted with **age** (recipients in the backup image env).
- Distinct Postgres role `mtm_backup` (SELECT only, past row-level security: a dump holds every fleet).
- Retention: `BACKUP_RETENTION_DAYS` (default 14), with a minimum keep count.
- Drill: `scripts/backup-drill.sh` — seed, back up, destroy, restore, compare
  every table and object. `images.yml` runs it after Trivy, on a change to
  what the images are built from and weekly.

## Immutability story

| Layer              | Guarantee                                                   |
| ------------------ | ----------------------------------------------------------- |
| Ciphertext on disk | age; without the identity file the dump is opaque           |
| Application role   | cannot DROP/TRUNCATE ledger tables                          |
| Backup role        | cannot write                                                |
| Host / off-site    | operator-owned; this repository does not claim WORM storage |

The attachments bucket must not keep what is deleted from it. Removing an
attachment, erasing a driver, and an upload that expires, is rejected or is
copied to its final key each queue the object for deletion
(`packages/services/src/evidence/object-deletions.ts`): it is deleted as soon as
the transaction commits, and the worker's `purge-object-deletions` job retries
until the store confirms. The delete is a plain S3 `DeleteObject` with no
version id (`packages/platform/src/storage/objects.ts`). On a bucket with versioning,
which object lock requires, that only adds a delete marker: the bytes stay as
an older version, and a locked one cannot be removed before its retention
ends, so an erasure would not erase. Neither versioning nor object lock belongs
on that bucket. The drill proves a clean restore from the age ciphertext
alone.

## RTO / RPO (measured expectations)

| Metric | Target                                             | How it is known                                               |
| ------ | -------------------------------------------------- | ------------------------------------------------------------- |
| RPO    | ≤ 26 h (`BACKUP_MAX_AGE_HOURS`)                    | Healthcheck / drill refuses a dump older than this            |
| RTO    | ≤ 30 min for a fleet of this size on a 2-core host | Backup drill wall time on CI; re-measure after a real restore |

These are expectations for operators, not SLAs enforced in code. After any
production restore, record the actual minutes in the host runbook (outside
this repository).
