# Runbook: move the stack to a new PostgreSQL major

Once per PostgreSQL major, the first time a release whose `docker-compose.yml`
names the next major is deployed. The majors written below are those of the
last move, from 17 to 18, made in production on 2026-10-04; for the next one,
read each of them one higher. The move is a backup and a restore, and a deploy
without it stops rather than starts.

A data directory written by one major does not open under the next. The
image keeps each major's cluster in a directory of its own under the one mount
(`/var/lib/postgresql/18/docker`), and when it finds another major's files in
that mount it exits instead of creating an empty cluster beside them.

**Until the move below has been made, deploying the new release changes
nothing and loses nothing.** `docker compose up -d` fails: `db` exits and says
why ("… there appears to be PostgreSQL data in: /var/lib/postgresql …"), and
`migrate`, `app`, `worker` and `backup` never start, because each waits on the
one before it. The books are untouched. Putting the previous release's tree
back and running `docker compose up -d` brings the stack back as it was.

`scripts/rehearse-postgres-major.sh --from <the release you run>` rehearses
every step below on a throwaway stack, with both releases' own images. Run it
before the day; it needs Docker and nothing of yours.

Everything below runs on the host, in the deployment directory, as the user
that runs the stack. Host names and paths stay in the operator's own runbooks,
not here. `mytaximanager_mtm_pgdata` is the database volume's name (the
project's name, then the volume's, both from `docker-compose.yml`).

## What you need

- The age identity that opens the backups (`AGE_PUBLIC_KEY`'s secret half). It
  is not on the host; bring it for the restore and take it away afterwards.
- Room for a second copy of the database volume
  (`docker system df -v | grep mtm_pgdata`).
- A window with the application stopped, from step 1 to step 6. On books of a
  few thousand lines the restore takes seconds; the window is the checks.
- This release's `docker/database-snapshot.sh`, copied beside the stack
  beforehand. It reads any release's database and writes nothing.

## 1. On the release that runs today: stop, record, back up

```bash
docker compose stop app worker
./database-snapshot.sh > before.txt
docker compose run --rm --no-deps backup once
docker/verify-backup-identity.sh --identity /path/to/age-identity.txt
docker compose down
```

`before.txt` is the books as one line per table (its row count, and a digest
of its rows), per column, constraint, index, trigger, function, grant and
role. Nothing readable is in it. The backup run is the one a night would have
made, by this release's own backup service: its dump is what crosses.
`verify-backup-identity.sh` must end on a dump it opened whole, with the
identity you hold; if it does not, stop here and start the stack again.
`down` stops and removes the containers. It removes no volume.

## 2. Set the previous major's volume aside

Ship the new release's tree and build its images; nothing is started yet.

```bash
docker compose build
docker volume create mytaximanager_mtm_pgdata_previous
docker run --rm --user 0 --entrypoint /bin/sh \
  -v mytaximanager_mtm_pgdata:/from:ro \
  -v mytaximanager_mtm_pgdata_previous:/to \
  mytaximanager-backup -c 'cp -a /from/. /to/ && test -s /to/PG_VERSION'
docker volume rm mytaximanager_mtm_pgdata
```

The copy is the way back (step 7), made with the database stopped, so it is a
whole cluster. Any image with a shell does; `mytaximanager-backup` is the one
the build above has just made. Only once the copy has answered is the volume
removed, and it is removed, not renamed: the stack must find its database
volume empty, under its own name, which is what tells the image to create the
new major's cluster.

Do not run `docker compose up -d` at this point. With the volume gone it would
create an empty database, migrate it, and serve books with nothing in them.

## 3. Restore the dump into the new major

```bash
docker/restore.sh --identity /path/to/age-identity.txt --no-objects
```

It refuses while `app` or `worker` runs, starts `db` (which now creates a
PostgreSQL 18 cluster, page checksums on) and `storage`, loads the newest dump
into the empty database as its owner, then runs `migrate`: the migrations this
release adds, the application role and the backup role with exactly the grants
provisioning allows. `--no-objects` because the photographs never left: the
object store's volume is not touched by any of this.

## 4. Compare

```bash
docker/database-snapshot.sh > after.txt
diff <(grep '^rows ' before.txt) <(grep '^rows ' after.txt)
diff before.txt after.txt
```

The first `diff` is the one that must be read: every table holds the rows it
held. It prints the `_prisma_migrations` line when this release carries new
migrations, a table those migrations add, and nothing else. The second is
empty when the release carries no new migration; otherwise it is those
migrations, and only them — a column and its constraints, an enum's new value
— with no `trigger` or `function` line removed. A line that is not explained
by a migration of this release is a reason to go back (step 7).

Then the server itself:

```bash
docker compose exec -T db psql -X -U mtm -d mytaximanager -Atc \
  "SELECT version(); SHOW data_checksums"
grep '^role ' after.txt
```

`mtm_app` reads `superuser=false createdb=false createrole=false
bypassrls=false`: the application still owns no table, cannot switch a trigger
off, and sees only the fleet its session names. `mtm_backup` reads the same but
`bypassrls=true`: a dump is every fleet's books, and `pg_dump` refuses a table
its policies would filter.

## 5. Start the stack

```bash
docker compose up -d --wait
docker compose ps
```

Every service is up and healthy. Sign in, and read a figure you know: the
cash balance, the last day recorded.

## 6. Back up the new major

```bash
docker compose run --rm --no-deps backup once
docker/verify-backup-identity.sh --identity /path/to/age-identity.txt
```

The first dump written by the new client, opened with the identity you hold.
The window ends here.

## 7. The way back

Before step 2, nothing has changed: put the previous release's tree back and
`docker compose up -d`. This also holds after a deploy that was refused — the
refused start leaves an empty `18/` directory in the volume, which PostgreSQL
17 ignores.

From step 2 on, and until the application has taken a write on the new major:

```bash
docker compose down
# put the previous release's tree back, then:
docker volume rm mytaximanager_mtm_pgdata
docker volume create mytaximanager_mtm_pgdata
docker run --rm --user 0 --entrypoint /bin/sh \
  -v mytaximanager_mtm_pgdata_previous:/from:ro \
  -v mytaximanager_mtm_pgdata:/to \
  mytaximanager-backup -c 'cp -a /from/. /to/'
docker compose up -d --wait
```

The previous major starts on the cluster that was set aside, and its snapshot
is `before.txt` line for line.

Once the application has recorded on the new major, the way back loses what it
recorded: a dump written by PostgreSQL 18 does not load into 17. That is why
the comparison comes before the stack is started, and why step 5 ends on a
figure read by a person.

Keep `mytaximanager_mtm_pgdata_previous` until a night's backup on the new
major has been verified, then `docker volume rm` it. It is a copy of the books:
it is not encrypted, and it should not outlive its use.

## A development database

`docker-compose.dev.yml` moves with the production file, and refuses the same
way. A development database that holds nothing worth keeping is dropped
(`docker volume rm mytaximanager-dev_pgdata`, then `docker compose -f
docker-compose.dev.yml up -d`, `pnpm db:migrate`, `pnpm db:seed` and
`pnpm db:test:setup`). One that does is dumped under the previous major first:
`pg_dumpall -U mtm` from the old container, the volume removed, the dump fed
to `psql -U mtm -d postgres` in the new one.
