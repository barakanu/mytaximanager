#!/usr/bin/env bash
#
# Rehearses the move of a stack to the PostgreSQL major this checkout runs, on
# books a previous release wrote — with both releases' own compose files, their
# own images and docker/restore.sh, so what passes here is what an operator
# would run (docs/postgres-major-upgrade.md, step for step).
#
#   scripts/rehearse-postgres-major.sh --from REF [--seed-dump FILE] [--keep]
#
#   --from REF        the release the stack runs today: a tag or a commit of
#                     this repository whose docker-compose.yml runs the
#                     previous PostgreSQL major (v0.7.0 runs 17)
#   --seed-dump FILE  books to load into the old stack before the move: a
#                     `pg_dump --format=custom` of a database with REF's
#                     schema. Without it, the old stack opens a first account
#                     and writes two ledger lines.
#   --keep            leave the project, its volumes and the work directory
#
# Nothing here reads a database of yours. Everything happens inside one Compose
# project, MTM_REHEARSAL_PROJECT (default mtm_pgmajor_e2e), held to the
# disposable-name rule the drill uses (scripts/test-database-url.ts,
# isFixtureDisposable): its volumes, its network and its images are destroyed
# on the way out. Needs Docker with the compose plugin, git and node. Ten to
# fifteen minutes on a cold cache: it builds two images of REF and four of this
# checkout.
#
# What it proves, in the order an operator meets it:
#   - the old stack's own backup opens: the dump of the previous major is
#     written by its backup service, encrypted, before anything is touched
#   - a deploy of this checkout over the previous major's volume stops at `db`:
#     PostgreSQL exits without touching the files, and `migrate`, `app` and
#     `worker` never start — no empty database comes up
#   - the previous release still opens that volume after the refused start
#   - after the volume is set aside and the dump restored with
#     docker/restore.sh, every table holds the rows it held (and, when this
#     checkout carries no migration REF lacks, the same snapshot line for
#     line: digests, columns, constraints, indexes, triggers, functions, grants)
#   - the application role still owns nothing and can alter nothing, the
#     ledger still refuses an update and a truncate, the backup role still
#     reads everything and writes nothing
#   - the whole stack comes up healthy on the new major, and its backup service
#     dumps it with the new client
#   - the way back: the previous release on the volume that was set aside
#     holds the same books it held

set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
project=${MTM_REHEARSAL_PROJECT:-mtm_pgmajor_e2e}
from=
seed_dump=
keep=0

usage() {
  sed -n '3,19p' "$0" | sed 's/^# \{0,1\}//' >&2
}

while [[ $# -gt 0 ]]; do
  case $1 in
    --from)
      from=${2:?--from needs a tag or a commit}
      shift 2
      ;;
    --seed-dump)
      seed_dump=${2:?--seed-dump needs a file}
      shift 2
      ;;
    --keep)
      keep=1
      shift
      ;;
    *)
      usage
      exit 64
      ;;
  esac
done
if [[ -z "$from" ]]; then
  usage
  exit 64
fi
if [[ -n "$seed_dump" ]] && [[ ! -r "$seed_dump" ]]; then
  echo "rehearsal: cannot read the seed dump $seed_dump" >&2
  exit 64
fi

for tool in docker git node; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "The rehearsal needs $tool; it is not on PATH." >&2
    exit 1
  fi
done
if ! docker compose version >/dev/null 2>&1; then
  echo "The rehearsal needs Docker's compose plugin (\`docker compose version\` failed)." >&2
  exit 1
fi
from_commit=$(git -C "$repo" rev-parse --verify --quiet "$from^{commit}") || {
  echo "rehearsal: $from names no commit of this repository" >&2
  exit 64
}

# The project, read as the database it holds: the same rule that decides which
# databases a fixture may empty decides which project this may destroy.
disposable=$(
  # shellcheck disable=SC2016 # `${project}` is a JavaScript template, expanded by node
  cd "$repo" && node --input-type=module -e '
    import { isFixtureDisposable } from "./scripts/test-database-url.ts";
    const project = process.argv[1];
    process.stdout.write(
      isFixtureDisposable(`postgresql://rehearsal@127.0.0.1:5432/${project}`) ? "yes" : "no",
    );
  ' "$project"
)
if [[ "$disposable" != "yes" ]]; then
  cat >&2 <<EOF
Refusing to rehearse in the Compose project "$project".

The rehearsal destroys everything in its project: the database volumes, the
object store, the backups. A project name that is not marked disposable is one
somebody may be using for real. Marked disposable means \`test\` or \`e2e\` as
one of the name's underscore-separated words (scripts/test-database-url.ts,
isFixtureDisposable). Leave MTM_REHEARSAL_PROJECT unset for the default.
EOF
  exit 1
fi

# Every variable the rehearsal decides for itself, cleared before Compose can
# see it: `--env-file` loses to a variable that is genuinely exported.
unset POSTGRES_PASSWORD POSTGRES_APP_PASSWORD POSTGRES_BACKUP_PASSWORD \
  STORAGE_ACCESS_KEY STORAGE_SECRET_KEY STORAGE_BACKUP_ACCESS_KEY STORAGE_BACKUP_SECRET_KEY \
  STORAGE_BUCKET STORAGE_PUBLIC_URL \
  APP_URL APP_DOMAIN FILES_DOMAIN EDGE_NETWORK AGE_PUBLIC_KEY COOKIE_SECURE \
  BACKUP_RETENTION_DAYS BACKUP_KEEP_MIN BACKUP_DIR BACKUP_REMOTE MTM_GIT_SHA

work=$(mktemp -d "${TMPDIR:-/tmp}/$project.XXXXXX")
old_tree=$work/old
bucket=mtm-rehearsal
edge_network=$project-edge
data_volume=${project}_mtm_pgdata
aside_volume=${project}_mtm_pgdata_previous

# The two releases, as one project: the same volumes, the same network, the
# same `.env`, which is what "deploying the new tree over the old one" means.
old_args=(
  --project-name "$project"
  --project-directory "$old_tree"
  --file "$old_tree/docker-compose.yml"
  --file "$work/old.yml"
  --env-file "$work/stack.env"
)
new_args=(
  --project-name "$project"
  --project-directory "$repo"
  --file "$repo/docker-compose.yml"
  --file "$work/new.yml"
  --env-file "$work/stack.env"
)

old() {
  docker compose "${old_args[@]}" "$@"
}

new() {
  docker compose "${new_args[@]}" "$@"
}

step() {
  printf '\n--- %s\n' "$*"
}

pass() {
  printf 'PASS  %s\n' "$*"
}

fail() {
  printf 'FAIL  %s\n' "$*" >&2
  exit 1
}

teardown() {
  local status=$?
  if [[ "$status" -ne 0 ]]; then
    new logs --no-color --tail 60 db migrate backup 2>/dev/null || true
  fi
  if [[ "$keep" -eq 1 ]]; then
    echo "Kept: compose project $project, volume $aside_volume, network $edge_network, work directory $work"
  else
    new down --volumes --remove-orphans >/dev/null 2>&1 || true
    docker volume rm "$aside_volume" >/dev/null 2>&1 || true
    docker network rm "$edge_network" >/dev/null 2>&1 || true
    docker image rm "$project-migrate:old" "$project-backup:old" "$project-migrate:new" \
      "$project-backup:new" "$project-app:new" "$project-worker:new" >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
  exit "$status"
}
trap teardown EXIT

random_hex() {
  od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
}

# psql in the running `db` container of whichever release is up, as the owner.
psql_owner() {
  docker compose "${current_args[@]}" exec -T db \
    psql -X -q -v ON_ERROR_STOP=1 -U mtm -d mytaximanager -At "$@"
}

# The same, as another role: over TCP, so the password is asked for.
psql_as() {
  local role=$1 password=$2
  shift 2
  docker compose "${current_args[@]}" exec -T -e PGPASSWORD="$password" db \
    psql -X -q -h 127.0.0.1 -U "$role" -d mytaximanager -At -v ON_ERROR_STOP=1 "$@"
}

# The operator's own tool, pointed at whichever release is up.
snapshot() {
  "$repo/docker/database-snapshot.sh" -- "${current_args[@]}"
}

server_major() {
  psql_owner -c "SELECT current_setting('server_version_num')::int / 10000"
}

# Every service of the project that is running, one name per line.
running() {
  new ps --status running --services
}

# Whether a volume holds a path. As root, in an image with a shell: the cluster's
# directory is its owner's alone.
volume_holds() {
  # shellcheck disable=SC2016 # expanded by the container's shell
  docker run --rm --user 0 --entrypoint /bin/sh -v "$1:/volume:ro" "$helper_image" \
    -c 'test -e "/volume/$1"' sh "$2"
}

step "Configuration"
owner_password=rehearsal-owner-$(random_hex 12)
app_password=rehearsal-app-$(random_hex 12)
backup_password=rehearsal-backup-$(random_hex 12)
write_env() {
  cat >"$work/stack.env" <<EOF
POSTGRES_PASSWORD=$owner_password
POSTGRES_APP_PASSWORD=$app_password
POSTGRES_BACKUP_PASSWORD=$backup_password
STORAGE_ACCESS_KEY=rehearsal-$(random_hex 6)
STORAGE_SECRET_KEY=rehearsal-$(random_hex 16)
STORAGE_BUCKET=$bucket
APP_URL=https://app.rehearsal.invalid
STORAGE_PUBLIC_URL=https://files.rehearsal.invalid
APP_DOMAIN=app.rehearsal.invalid
FILES_DOMAIN=files.rehearsal.invalid
EDGE_NETWORK=$edge_network
AGE_PUBLIC_KEY=$1
BACKUP_RETENTION_DAYS=14
BACKUP_KEEP_MIN=2
EOF
}
# One override per release: its images under names of their own, so building
# one does not replace the other's; the backups on a volume of the project;
# and the routing labels off, so an edge running on the same host finds no
# second definition of a real stack's routers.
override() {
  cat <<EOF
services:
  storage:
    labels:
      traefik.enable: "false"
  app:
    image: $project-app:$1
    labels:
      traefik.enable: "false"
  worker:
    image: $project-worker:$1
  migrate:
    image: $project-migrate:$1
  backup:
    image: $project-backup:$1
    volumes:
      - backups:/backups
  restore:
    image: $project-backup:$1
    volumes:
      - backups:/backups
volumes:
  backups: {}
EOF
}
override old >"$work/old.yml"
override new >"$work/new.yml"
mkdir -p "$old_tree"
git -C "$repo" archive "$from_commit" | tar -x -C "$old_tree"
# Compose needs every required variable to parse the file at all; the real key
# replaces this placeholder once the image that generates it exists.
write_env age1placeholder
storage_env=$(grep '^STORAGE_' "$work/stack.env")
docker network inspect "$edge_network" >/dev/null 2>&1 ||
  docker network create "$edge_network" >/dev/null
old_image=$(old config --format json | node -e '
  let text = "";
  process.stdin.on("data", (chunk) => (text += chunk));
  process.stdin.on("end", () => process.stdout.write(JSON.parse(text).services.db.image));')
new_image=$(new config --format json | node -e '
  let text = "";
  process.stdin.on("data", (chunk) => (text += chunk));
  process.stdin.on("end", () => process.stdout.write(JSON.parse(text).services.db.image));')
[[ "$old_image" != "$new_image" ]] || fail "$from runs the database image this checkout runs: nothing to cross"
pass "from $from (${old_image%%@*}) to this checkout (${new_image%%@*})"

step "Building the images of $from and of this checkout"
old build migrate backup >"$work/build-old.log" 2>&1 || {
  tail -n 40 "$work/build-old.log" >&2
  fail "the images of $from did not build"
}
new build migrate backup app worker >"$work/build-new.log" 2>&1 || {
  tail -n 40 "$work/build-new.log" >&2
  fail "the images of this checkout did not build"
}
helper_image=$project-backup:new
pass "two images of $from, four of this checkout"

step "The stack as it runs today"
identity=$work/age-identity.txt
docker run --rm --entrypoint age-keygen "$project-backup:old" >"$identity" 2>/dev/null
chmod 600 "$identity"
public_key=$(docker run --rm -i --entrypoint age-keygen "$project-backup:old" -y <"$identity")
# Rewritten with the key, and with the storage credentials it already had: the
# store was not started yet, but nothing below may depend on that.
write_env "$public_key"
{
  grep -v '^STORAGE_ACCESS_KEY=\|^STORAGE_SECRET_KEY=\|^STORAGE_BUCKET=' "$work/stack.env"
  printf '%s\n' "$storage_env"
} >"$work/stack.env.next"
mv "$work/stack.env.next" "$work/stack.env"

current_args=("${old_args[@]}")
old up --detach --wait db storage
old_major=$(server_major)
if [[ -n "$seed_dump" ]]; then
  # Owners and grants are left out, as docker/restore.sh leaves them out: the
  # migrate service that follows provisions the roles of this stack.
  old exec -T db pg_restore --exit-on-error --single-transaction --no-owner --no-privileges \
    -U mtm -d mytaximanager <"$seed_dump" || fail "the seed dump did not load into $from's schema"
  old run --rm --no-deps -T migrate >/dev/null
else
  old run --rm --no-deps -T migrate >/dev/null
  locale=$(psql_owner -c 'SELECT code FROM locales ORDER BY code LIMIT 1')
  old run --rm --no-deps -T migrate node bootstrap-manager.js \
    --name "Ada Lovelace" --username lovelace --locale "$locale" >/dev/null 2>&1 ||
    fail "the migrate image of $from could not open the first account"
  # Dated where the fleet is, not where the server is (docker/verify-backup-restore.sh).
  psql_owner <<'SQL'
INSERT INTO ledger_entries (id, account, amount, date, kind, note, "groupId", "createdById")
SELECT gen_random_uuid(), 'CASH', 125000, (now() AT TIME ZONE o."timeZone")::date, 'ADJUSTMENT', 'rehearsal', gen_random_uuid(), u.id
  FROM users u, operations o;
INSERT INTO ledger_entries (id, account, amount, date, kind, note, "groupId", "createdById")
SELECT gen_random_uuid(), 'MAINTENANCE_FUND', -4000, (now() AT TIME ZONE o."timeZone")::date, 'ADJUSTMENT', 'rehearsal', gen_random_uuid(), u.id
  FROM users u, operations o;
SQL
fi
# One photograph, so the object store is crossed with something in it.
canary=rehearsal-canary-$(random_hex 16)
day=$(date -u +%Y-%m-%d)
object_key=${day:0:7}/$day/$(cat /proc/sys/kernel/random/uuid).jpg
old run --rm --no-deps -T backup rclone mkdir "mtmstore:$bucket"
printf '%s' "$canary" |
  old run --rm --no-deps -T backup rclone rcat --header-upload "Content-Type: image/jpeg" "mtmstore:$bucket/$object_key"
snapshot >"$work/before.txt"
ledger_lines=$(psql_owner -c 'SELECT count(*) FROM ledger_entries')
[[ "$ledger_lines" -gt 0 ]] || fail "the old stack's ledger is empty: nothing to carry across"
tables=$(grep -c '^rows ' "$work/before.txt")
rows=$(awk '$1 == "rows" { total += $3 } END { print total }' "$work/before.txt")
migrations_before=$(awk '$1 == "rows" && $2 == "_prisma_migrations" { print $3 }' "$work/before.txt")
pass "PostgreSQL $old_major: $tables tables, $rows rows, $ledger_lines ledger lines, $migrations_before migrations, $(grep -c '^trigger ' "$work/before.txt") triggers"

step "1. The last backup of the previous major, with the application stopped"
old run --rm --no-deps -T backup once || fail "the old stack's backup run failed"
dumps=$(old run --rm --no-deps -T --entrypoint /bin/sh backup -c \
  "find /backups -maxdepth 1 -name 'mytaximanager-*.dump.age' | wc -l")
[[ "$dumps" = 1 ]] || fail "expected one dump in the backup tree, found $dumps"
pass "one encrypted dump, written by $from's own backup service"
old down >/dev/null 2>&1
pass "the old stack is stopped; its volumes stand"

step "2. Deploying this checkout over the previous major's volume"
# The operator's own command. It must fail: `db` exits, and nothing that waits
# on it starts.
if new up --detach >"$work/refused-up.log" 2>&1; then
  cat "$work/refused-up.log" >&2
  fail "\`docker compose up -d\` succeeded over the previous major's volume"
fi
db_container=$(new ps --all --quiet db)
[[ -n "$db_container" ]] || fail "no db container was created"
new logs --no-color db >"$work/refused-db.log" 2>&1
grep -q "there appears to be PostgreSQL data in" "$work/refused-db.log" ||
  fail "the database did not say why it refused to start"
for service in migrate app worker backup; do
  if running | grep -qx "$service"; then fail "'$service' is running although the database refused to start"; fi
  container=$(new ps --all --quiet "$service")
  if [[ -n "$container" ]]; then
    started=$(docker inspect --format '{{.State.StartedAt}}' "$container")
    case $started in
      0001-01-01*) ;;
      *) fail "'$service' was started ($started) although the database refused to start" ;;
    esac
  fi
done
if running | grep -qx db; then
  health=$(docker inspect --format '{{.State.Health.Status}}' "$db_container")
  [[ "$health" != healthy ]] || fail "the database reports healthy over the previous major's volume"
fi
new down >/dev/null 2>&1
volume_holds "$data_volume" PG_VERSION || fail "the previous major's files are gone from the volume"
if volume_holds "$data_volume" "$(echo "$new_image" | sed -E 's/^[^:]+:([0-9]+).*/\1/')/docker/PG_VERSION"; then
  fail "a cluster of the new major was initialised beside the previous major's files"
fi
pass "\`up -d\` failed; db refused to start and said why; migrate, app, worker and backup never started"
pass "the previous major's files are untouched, and no new cluster was created beside them"

step "3. The previous release still opens that volume"
current_args=("${old_args[@]}")
old up --detach --wait db >/dev/null 2>&1
snapshot >"$work/after-refusal.txt"
cmp -s "$work/before.txt" "$work/after-refusal.txt" ||
  fail "the books differ after the refused start: $(diff "$work/before.txt" "$work/after-refusal.txt" | head -n 5)"
old down >/dev/null 2>&1
pass "PostgreSQL $old_major starts on it, and the books are line for line what they were"

step "4. Setting the previous major's volume aside"
docker volume create "$aside_volume" >/dev/null
docker run --rm --user 0 --entrypoint /bin/sh \
  -v "$data_volume:/from:ro" -v "$aside_volume:/to" "$helper_image" -c '
    set -eu
    cp -a /from/. /to/
    test -s /to/PG_VERSION
    test "$(cd /from && find base global pg_wal pg_xact -type f | wc -l)" = \
         "$(cd /to && find base global pg_wal pg_xact -type f | wc -l)"'
docker volume rm "$data_volume" >/dev/null
pass "copied to $aside_volume, file for file; $data_volume removed"

step "5. Restoring the dump into the new major"
current_args=("${new_args[@]}")
"$repo/docker/restore.sh" --identity "$identity" --no-objects -- "${new_args[@]}" >"$work/restore.log" 2>&1 || {
  cat "$work/restore.log" >&2
  fail "docker/restore.sh failed"
}
new_major=$(server_major)
[[ "$new_major" -gt "$old_major" ]] || fail "the restored database runs PostgreSQL $new_major, not a later major than $old_major"
[[ "$(psql_owner -c 'SHOW data_checksums')" = on ]] || fail "the new cluster has no page checksums"
pass "restored into PostgreSQL $new_major, page checksums on, migrated and granted by this checkout's migrate image"

step "6. The books, before and after"
snapshot >"$work/after.txt"
grep '^rows ' "$work/before.txt" | grep -v '^rows _prisma_migrations ' >"$work/rows-before.txt"
grep '^rows ' "$work/after.txt" | grep -v '^rows _prisma_migrations ' >"$work/rows-after.txt"
# 20261014190000_fleets_are_tenants carries books written before fleets into
# one fleet, and makes every account a member of it: those two tables are the
# conversion's, and are held to what it converts rather than to zero.
cp "$work/rows-after.txt" "$work/rows-compared.txt"
if ! grep -q '^rows fleets ' "$work/rows-before.txt"; then
  accounts=$(awk '$2 == "users" { print $3 }' "$work/rows-before.txt")
  [[ "$(awk '$2 == "fleets" { print $3 }' "$work/rows-after.txt")" = 1 ]] ||
    fail "the books did not become one fleet: $(grep '^rows fleets ' "$work/rows-after.txt")"
  [[ "$(awk '$2 == "memberships" { print $3 }' "$work/rows-after.txt")" = "$accounts" ]] ||
    fail "not every one of the $accounts accounts became a member of that fleet"
  grep -Ev '^rows (fleets|memberships) ' "$work/rows-after.txt" >"$work/rows-compared.txt"
  pass "the books became one fleet, and each of the $accounts accounts a member of it"
fi
# 20261016192422_passkeys_optional_until_required writes the platform's one
# settings row: books that predate it get that row. Its switch became
# `requireMfa` (20261017070000_totp_beside_passkeys) and was then frozen on
# (20261017094500_require_mfa_is_frozen): every account owes a second factor,
# and enrolls one at its next sign-in.
if ! grep -q '^rows platform_settings ' "$work/rows-before.txt"; then
  [[ "$(awk '$2 == "platform_settings" { print $3 }' "$work/rows-after.txt")" = 1 ]] ||
    fail "the platform's settings are not one row: $(grep '^rows platform_settings ' "$work/rows-after.txt")"
  [[ "$(psql_owner -c 'SELECT "requireMfa" FROM platform_settings')" = t ]] ||
    fail "the move left a second factor optional"
  grep -Ev '^rows platform_settings ' "$work/rows-compared.txt" >"$work/rows-settings.txt"
  mv "$work/rows-settings.txt" "$work/rows-compared.txt"
  pass "the platform's settings are one row, and every account owes a second factor"
fi
# Any other table this checkout's migrations add holds no row a previous release wrote.
unequal=$(diff "$work/rows-before.txt" "$work/rows-compared.txt" | grep '^[<>]' | grep -v '^> rows [a-z_]* 0$' || true)
[[ -z "$unequal" ]] || fail "row counts differ: $unequal"
migrations_after=$(awk '$1 == "rows" && $2 == "_prisma_migrations" { print $3 }' "$work/after.txt")
[[ "$migrations_after" -ge "$migrations_before" ]] || fail "migrations went from $migrations_before to $migrations_after"
pass "every table holds the rows it held ($tables tables, $rows rows)"
if [[ "$migrations_after" = "$migrations_before" ]]; then
  cmp -s "$work/before.txt" "$work/after.txt" ||
    fail "same schema, different snapshot: $(diff "$work/before.txt" "$work/after.txt" | head -n 6)"
  pass "same migrations on both sides: the two snapshots are identical, $(wc -l <"$work/after.txt" | tr -d ' ') lines (digests, columns, constraints, indexes, triggers, functions, grants)"
else
  # A migration this checkout adds may retire a guard on purpose, for another
  # that says the rule better: what one of them drops by name is not lost.
  # Anything else that disappears is.
  migrations_dir=packages/database/prisma/migrations
  retired=$(comm -13 \
    <(git -C "$repo" ls-tree --name-only "$from_commit" "$migrations_dir/" | sed 's#.*/##' | sort) \
    <(ls "$repo/$migrations_dir" | sort) |
    while read -r migration; do
      [[ -f "$repo/$migrations_dir/$migration/migration.sql" ]] || continue
      sed -nE \
        -e 's/.*DROP TRIGGER (IF EXISTS )?"([^"]+)" ON "([^"]+)".*/trigger \3 \2/p' \
        -e 's/.*DROP FUNCTION (IF EXISTS )?"([^"]+)".*/function \2/p' \
        "$repo/$migrations_dir/$migration/migration.sql"
    done | sort -u)
  # By name: a migration may give a function a new body, which is its digest.
  # A trigger is its table and its name; a function, its name.
  for named in "trigger 1-3" "function 1-2"; do
    kind=${named% *}
    lost=$(comm -23 <(grep "^$kind " "$work/before.txt" | cut -d' ' -f"${named#* }" | sort -u) \
      <(grep "^$kind " "$work/after.txt" | cut -d' ' -f"${named#* }" | sort -u) |
      comm -23 - <(grep "^$kind " <<<"$retired" | sort -u))
    [[ -z "$lost" ]] || fail "a $kind is gone, and no migration of this checkout drops it: $lost"
  done
  gone=$(comm -23 <(grep -E '^(trigger|function) ' "$work/before.txt" | cut -d' ' -f1-3 | sed -E 's/^(function [^ ]+) .*/\1/' | sort -u) \
    <(grep -E '^(trigger|function) ' "$work/after.txt" | cut -d' ' -f1-3 | sed -E 's/^(function [^ ]+) .*/\1/' | sort -u) | paste -sd, - | sed 's/,/, /g')
  pass "$((migrations_after - migrations_before)) migration(s) of this checkout applied after the restore; no trigger and no function was lost${gone:+ (retired by those migrations: $gone)}"
fi

step "7. The roles, and what guards the ledger"
grep -q '^role mtm_app superuser=false createdb=false createrole=false bypassrls=false login=true$' "$work/after.txt" ||
  fail "the application role is not the plain role it should be: $(grep '^role mtm_app' "$work/after.txt")"
grep -q '^role mtm_backup superuser=false createdb=false createrole=false bypassrls=true login=true$' "$work/after.txt" ||
  fail "the backup role is not the plain role it should be: $(grep '^role mtm_backup' "$work/after.txt")"
[[ "$(grep '^owner ' "$work/after.txt" | grep -cv ' mtm$' || true)" = 0 ]] || fail "a table is not the schema owner's"
# The application sees a fleet's rows once its session names that fleet, as
# every request does; the books are the one fleet's.
fleet=$(psql_owner -c 'SELECT id FROM fleets LIMIT 1')
[[ "$(psql_as mtm_app "$app_password" -c "SET app.fleet_id = '$fleet'; SELECT count(*) FROM ledger_entries")" = "$ledger_lines" ]] ||
  fail "the application role does not read the ledger"
for refused in \
  'CREATE TABLE rehearsal_probe (id int)' \
  'ALTER TABLE ledger_entries DISABLE TRIGGER ALL' \
  'DROP TRIGGER ledger_entries_are_immutable ON ledger_entries' \
  'TRUNCATE ledger_entries' \
  'UPDATE ledger_entries SET amount = amount + 1' \
  'DELETE FROM ledger_entries'; do
  if psql_as mtm_app "$app_password" -c "$refused" >/dev/null 2>&1; then
    fail "the application role may: $refused"
  fi
done
for refused in 'UPDATE ledger_entries SET amount = amount + 1' 'DELETE FROM ledger_entries' 'TRUNCATE ledger_entries'; do
  if psql_owner -c "$refused" >/dev/null 2>&1; then fail "the ledger let its owner: $refused"; fi
done
[[ "$(psql_as mtm_backup "$backup_password" -c 'SELECT count(*) FROM ledger_entries')" = "$ledger_lines" ]] ||
  fail "the backup role does not read the ledger"
if psql_as mtm_backup "$backup_password" -c 'SET default_transaction_read_only = off; UPDATE users SET name = name' >/dev/null 2>&1; then
  fail "the backup role may update rows"
fi
pass "the application role has no DDL and cannot rewrite or empty the ledger; the append-only triggers refuse the owner too"
pass "the backup role reads every line and writes none"

step "8. The whole stack on the new major"
new up --detach --wait >"$work/up.log" 2>&1 || {
  cat "$work/up.log" >&2
  fail "the stack did not come up healthy"
}
for service in db storage app worker backup; do
  running | grep -qx "$service" || fail "'$service' is not running"
done
new exec -T app node -e '
  fetch("http://127.0.0.1:3000/api/health")
    .then(async (response) => {
      const body = await response.text();
      if (!response.ok) throw new Error(`${response.status} ${body}`);
      process.stdout.write(body);
    })
    .catch((error) => { console.error(String(error)); process.exit(1); });' >"$work/health.json" ||
  fail "the application does not report healthy"
[[ "$(new run --rm --no-deps -T backup rclone cat "mtmstore:$bucket/$object_key")" = "$canary" ]] ||
  fail "the photograph written before the move does not read back"
new run --rm --no-deps -T backup once || fail "the backup run on the new major failed"
snapshot >"$work/after-up.txt"
# The worker's slot bookkeeping (a fleet's jobs and the platform's) and its
# deliveries are what a running stack writes; the books are everything else.
grep '^rows ' "$work/after-up.txt" | grep -v '^rows _prisma_migrations \|^rows scheduler_runs \|^rows platform_job_runs \|^rows notification_deliveries ' >"$work/rows-up.txt"
grep -v '^rows scheduler_runs \|^rows platform_job_runs \|^rows notification_deliveries ' "$work/rows-after.txt" >"$work/rows-restored.txt"
cmp -s "$work/rows-restored.txt" "$work/rows-up.txt" ||
  fail "the running stack changed the books: $(diff "$work/rows-restored.txt" "$work/rows-up.txt" | head -n 5)"
pass "db, storage, app, worker and backup are up; /api/health answers; the photograph reads back; pg_dump $new_major wrote a dump"

step "9. The way back"
new down >/dev/null 2>&1
docker volume rm "$data_volume" >/dev/null
docker volume create "$data_volume" >/dev/null
docker run --rm --user 0 --entrypoint /bin/sh \
  -v "$aside_volume:/from:ro" -v "$data_volume:/to" "$helper_image" -c 'cp -a /from/. /to/'
current_args=("${old_args[@]}")
old up --detach --wait db >/dev/null 2>&1
[[ "$(server_major)" = "$old_major" ]] || fail "the way back does not run PostgreSQL $old_major"
snapshot >"$work/rolled-back.txt"
cmp -s "$work/before.txt" "$work/rolled-back.txt" ||
  fail "the books on the way back differ: $(diff "$work/before.txt" "$work/rolled-back.txt" | head -n 5)"
old down >/dev/null 2>&1
pass "$from on the volume that was set aside: PostgreSQL $old_major, the books line for line what they were"

printf '\nThe move from PostgreSQL %s to %s is rehearsed.\n' "$old_major" "$new_major"
