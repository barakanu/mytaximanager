#!/usr/bin/env bash
#
# Backs up a throwaway stack, destroys it, restores it, and checks nothing was
# lost — with the production compose file, the production images and
# docker/restore.sh, so what passes here is what an operator would run.
#
#   docker/verify-backup-restore.sh [--no-build] [--keep]
#
#   --no-build  use images already tagged <project>-{migrate,backup}:verify
#   --keep      leave the project and its volumes up afterwards, for a look
#
# It needs no `.env`, and reads none when there is one: the variables the compose
# file insists on are given placeholder values here, and an override takes
# `env_file` off the two services that name it.
#
# The compose project is MTM_VERIFY_PROJECT (default mtm_drill_e2e). No port
# is published and every volume belongs to that project, so it runs beside any
# other stack on the machine and `docker compose down --volumes` removes all of
# it. `scripts/backup-drill.sh` is the way in on a developer's machine: it holds
# that project name to the disposable-name rule before anything is destroyed. The object store joins an edge network in production; here that is a
# network of the drill's own, created empty and removed afterwards, and the
# store's routing labels are switched off — an edge serving the deployment must
# not find a second definition of production's routers. Needs Docker with the
# compose plugin, and nothing else on the host.
#
# What it proves:
#   - dumps and objects are encrypted: nothing in the tree lacks the age header,
#     no PostgreSQL dump magic and no seeded marker is readable, no .tmp is left
#   - the database is dumped as a role that can read every row and write none
#   - the off-site copy mirrors the tree, and an erased object leaves it too
#   - after a change of key every object is encrypted to the new key, locally
#     and off-site, and no longer opens with the old one
#   - an object gone from the bucket is set aside, then deleted after retention
#   - a failed dump prunes nothing; a vanished bucket is refused, not mirrored;
#     retries of a failing run do not pile up dumps
#   - the healthcheck turns unhealthy once the last success is too old
#   - docker/verify-backup-identity.sh reports truthfully: it matches the
#     identity the stack encrypts to, refuses a key that was never this
#     stack's, refuses a dump cut short, and prints no secret key
#   - from the off-site copy alone, restore.sh — given both identities —
#     brings back every row of every table, every object byte for byte with its
#     content type, and an application role that can read the ledger but
#     neither truncate nor rewrite it
#   - an object whose decryption fails is not left half-restored in the bucket
#   - a restore over a database that is not empty is refused

set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
project=${MTM_VERIFY_PROJECT:-mtm_drill_e2e}
build=1
keep=0
for arg in "$@"; do
  case $arg in
    --no-build) build=0 ;;
    --keep) keep=1 ;;
    *)
      sed -n '3,14p' "$0" | sed 's/^# \{0,1\}//' >&2
      exit 64
      ;;
  esac
done

# Every variable this drill decides for itself, cleared before Compose can see
# it. `--env-file` loses to a variable that is genuinely exported, so a shell
# that had sourced a developer's `.env` — or a CI job that exports one — would
# silently point the rehearsal at a different network, bucket or host than the
# one it reports on. The drill is only worth reading if it tested what it says.
unset POSTGRES_PASSWORD POSTGRES_APP_PASSWORD POSTGRES_BACKUP_PASSWORD \
  STORAGE_ACCESS_KEY STORAGE_SECRET_KEY STORAGE_BACKUP_ACCESS_KEY STORAGE_BACKUP_SECRET_KEY \
  STORAGE_BUCKET STORAGE_PUBLIC_URL \
  APP_URL APP_DOMAIN FILES_DOMAIN EDGE_NETWORK AGE_PUBLIC_KEY \
  BACKUP_RETENTION_DAYS BACKUP_KEEP_MIN BACKUP_DIR BACKUP_REMOTE

work=$(mktemp -d "${TMPDIR:-/tmp}/$project.XXXXXX")
compose_args=(
  --project-name "$project"
  --project-directory "$repo"
  --file "$repo/docker-compose.yml"
  --file "$work/verify.yml"
  --env-file "$work/stack.env"
)
bucket=mtm-verify
offsite=/offsite/mtm
edge_network=$project-edge

dc() {
  docker compose "${compose_args[@]}" "$@"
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
    dc logs --no-color --tail 100 backup db storage 2>/dev/null || true
  fi
  if [[ "$keep" -eq 1 ]]; then
    echo "Kept: compose project $project, network $edge_network, work directory $work"
  else
    dc down --volumes --remove-orphans >/dev/null 2>&1 || true
    docker network rm "$edge_network" >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
  exit "$status"
}
trap teardown EXIT

# A shell in the backup image, with the backup tree and the off-site volume.
in_backup() {
  dc run --rm --no-deps -T --entrypoint /bin/sh backup -c "set -eu; $1"
}

backup() {
  dc run --rm --no-deps -T backup "$@"
}

# Every `.age` file under a path in the backup image opens with the identity
# given on standard input (which stays in the container's memory-backed /tmp).
decrypts_with() {
  # shellcheck disable=SC2016 # expanded by the container's shell
  dc run --rm --no-deps -T --entrypoint /bin/sh backup -c '
    set -eu
    cat >/tmp/identity
    find "$1" -type f -name "*.age" | while IFS= read -r f; do
      age -d -i /tmp/identity "$f" >/dev/null 2>&1 || { echo "does not open: $f"; exit 1; }
    done' sh "$2" <"$1"
}

# No `.age` file under a path opens with the identity given.
opens_none_with() {
  # shellcheck disable=SC2016 # expanded by the container's shell
  dc run --rm --no-deps -T --entrypoint /bin/sh backup -c '
    set -eu
    cat >/tmp/identity
    find "$1" -type f -name "*.age" | while IFS= read -r f; do
      if age -d -i /tmp/identity "$f" >/dev/null 2>&1; then echo "still opens: $f"; exit 1; fi
    done' sh "$2" <"$1"
}

psql_owner() {
  dc exec -T db psql -X -q -v ON_ERROR_STOP=1 -U mtm -d mytaximanager -At "$@"
}

random_hex() {
  od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
}

health_of_backup() {
  docker inspect --format '{{.State.Health.Status}}' "$(dc ps --quiet backup)"
}

wait_for_health() {
  local wanted=$1 tries=0
  until [[ "$(health_of_backup)" = "$wanted" ]]; do
    tries=$((tries + 1))
    [[ "$tries" -lt 60 ]] || fail "backup container never became $wanted (is $(health_of_backup))"
    sleep 1
  done
}

# Every table in public: its row count and a digest of its rows.
snapshot() {
  psql_owner <<'SQL'
SELECT c.relname || ' ' || (xpath('/row/s/text()', query_to_xml(format(
         'SELECT count(*) || '':'' || md5(coalesce(string_agg(t::text, E''\n'' ORDER BY t::text), '''')) AS s FROM %I.%I t',
         n.nspname, c.relname), false, true, '')))[1]::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
 ORDER BY c.relname;
SQL
}

step "Configuration"
owner_password=verify-owner-$(random_hex 12)
app_password=verify-app-$(random_hex 12)
backup_password=verify-backup-$(random_hex 12)
storage_access_key=verify-$(random_hex 6)
storage_secret_key=verify-$(random_hex 16)
# Rewritten when the key changes, so everything else must stay as it was.
write_env() {
  cat >"$work/stack.env" <<EOF
POSTGRES_PASSWORD=$owner_password
POSTGRES_APP_PASSWORD=$app_password
POSTGRES_BACKUP_PASSWORD=$backup_password
STORAGE_ACCESS_KEY=$storage_access_key
STORAGE_SECRET_KEY=$storage_secret_key
STORAGE_BUCKET=$bucket
APP_URL=http://localhost.invalid
STORAGE_PUBLIC_URL=http://files.localhost.invalid
APP_DOMAIN=localhost.invalid
FILES_DOMAIN=files.localhost.invalid
EDGE_NETWORK=$edge_network
AGE_PUBLIC_KEY=$1
BACKUP_RETENTION_DAYS=14
BACKUP_KEEP_MIN=2
EOF
}
cat >"$work/verify.yml" <<EOF
services:
  # Compose renders the whole file before it runs anything, so every service is
  # rendered here even though the drill starts only four of them. Nothing takes
  # an \`env_file\` off \`app\` and \`worker\` any more: they read no \`.env\`, and the
  # two that do (\`backup\`, \`restore\`) declare theirs \`required: false\` — which is
  # what lets this run on a clean checkout, CI's or a server's before the
  # production bootstrap, with no \`.env\` at all.
  storage:
    labels:
      traefik.enable: "false"
  migrate:
    image: $project-migrate:verify
  backup:
    image: $project-backup:verify
    environment:
      BACKUP_REMOTE: "offsite:$offsite"
      RCLONE_CONFIG_OFFSITE_TYPE: local
    volumes:
      - backups:/backups
      - offsite:/offsite
    healthcheck:
      interval: 2s
      timeout: 5s
      start_period: 0s
      retries: 1
  restore:
    image: $project-backup:verify
    environment:
      BACKUP_REMOTE: "offsite:$offsite"
      RCLONE_CONFIG_OFFSITE_TYPE: local
    volumes:
      - backups:/backups
      - offsite:/offsite
volumes:
  backups: {}
  offsite: {}
EOF
# Compose needs every required variable to parse the file at all; the real key
# replaces this placeholder once the image that generates it exists.
write_env age1placeholder
# `storage` declares the edge network external: it has to exist, with nobody on it.
docker network inspect "$edge_network" >/dev/null 2>&1 ||
  docker network create "$edge_network" >/dev/null

if [[ "$build" -eq 1 ]]; then
  step "Building the migrate and backup images"
  dc build migrate backup
fi

identity=$work/age-identity.txt
docker run --rm --entrypoint age-keygen "$project-backup:verify" >"$identity" 2>/dev/null
chmod 600 "$identity"
public_key=$(docker run --rm -i --entrypoint age-keygen "$project-backup:verify" -y <"$identity")
write_env "$public_key"
pass "throwaway age key pair generated"

step "Seeding a database and a bucket"
dc up --detach --wait db storage
dc run --rm --no-deps -T migrate >/dev/null
canary=verify-canary-$(random_hex 16)
# The account is opened the way a deployment opens its first one, through the
# migrate image's own door, which writes the user and the audit event that
# records it with the schema's columns, a real password digest and a language
# the database ships. The canary is its name, so both rows carry it.
locale=$(psql_owner -c 'SELECT code FROM locales ORDER BY code LIMIT 1')
dc run --rm --no-deps -T migrate node bootstrap-manager.js \
  --name "$canary" --username lovelace --locale "$locale" >/dev/null 2>&1 ||
  fail "the migrate image could not open the first account"
# No image the drill builds writes a ledger line — only the application does,
# and building it would double the drill — so the two lines are the one thing
# written in SQL, as the owner, each an adjustment by the account just opened.
#
# Dated where the fleet is, not where the server is. The migrate image has just
# started the activity on the fleet's today (`upsertOperatingTerms`, in the
# operations' time zone), and the database refuses a fact dated before that
# day. CURRENT_DATE is the session's day — UTC, in the container — which lags
# the fleet's for an hour out of every twenty-four: at 23:03 UTC on 2026-10-02
# CI wrote a line dated the 2nd into books that started on the 3rd, and the
# drill failed on its first step.
#
# Each line names its fleet: the books are a fleet's (`fleetId`), and a session
# of the owner sets no `app.fleet_id` for the column's default to read.
psql_owner -v canary="$canary" <<'SQL'
INSERT INTO ledger_entries (id, "fleetId", account, amount, date, kind, note, "groupId", "createdById")
SELECT gen_random_uuid(), o."fleetId", 'CASH', 125000, (now() AT TIME ZONE o."timeZone")::date, 'ADJUSTMENT', :'canary', gen_random_uuid(), u.id
  FROM users u, operations o;
INSERT INTO ledger_entries (id, "fleetId", account, amount, date, kind, note, "groupId", "createdById")
SELECT gen_random_uuid(), o."fleetId", 'MAINTENANCE_FUND', -4000, (now() AT TIME ZONE o."timeZone")::date, 'ADJUSTMENT', :'canary', gen_random_uuid(), u.id
  FROM users u, operations o;
SQL
entries=$(psql_owner -c 'SELECT count(*) FROM ledger_entries')
[[ "$entries" = 2 ]] || fail "seeded ledger holds $entries entries, expected 2"

day=$(date -u +%Y-%m-%d)
today=$(date -u +%Y%m%d)
new_key() {
  echo "${day:0:7}/$day/$(cat /proc/sys/kernel/random/uuid).$1"
}
key_photo=$(new_key jpg)
key_invoice=$(new_key pdf)
key_erased=$(new_key png)
mkdir -p "$work/objects"
{
  printf '%s' "$canary"
  head -c 200000 /dev/urandom
} >"$work/objects/photo"
# Above rclone's streaming cut-off, so the restore goes through a multipart upload.
head -c 7000000 /dev/urandom >"$work/objects/invoice"
head -c 1024 /dev/urandom >"$work/objects/erased"
backup rclone mkdir "mtmstore:$bucket"
backup rclone rcat --header-upload "Content-Type: image/jpeg" "mtmstore:$bucket/$key_photo" <"$work/objects/photo"
backup rclone rcat --header-upload "Content-Type: application/pdf" "mtmstore:$bucket/$key_invoice" <"$work/objects/invoice"
backup rclone rcat --header-upload "Content-Type: image/png" "mtmstore:$bucket/$key_erased" <"$work/objects/erased"
pass "2 ledger entries, 3 objects"
# The backup image runs as uid 10001. The backups volume inherits that owner
# from the image; the off-site stand-in has no counterpart there, so it is
# handed over once, as an operator would a directory on a real remote.
docker run --rm --user 0 --entrypoint chown -v "${project}_offsite:/offsite" "$project-backup:verify" \
  10001:10001 /offsite

as_backup_role() {
  dc exec -T -e PGPASSWORD="$backup_password" db \
    psql -X -q -h 127.0.0.1 -U mtm_backup -d mytaximanager -At -v ON_ERROR_STOP=1 -c "$1"
}
[[ "$(as_backup_role 'SELECT count(*) FROM ledger_entries')" = 2 ]] || fail "the backup role cannot read the ledger"
# A table the application may update, so only a missing grant can refuse it.
if as_backup_role 'SET default_transaction_read_only = off; UPDATE users SET name = name' 2>/dev/null; then
  fail "the backup role may update rows"
fi
pass "the backup role reads the ledger and may not change it"

step "First backup run"
backup once || fail "the first backup run failed"
in_backup "
  cd /backups
  test \"\$(find . -maxdepth 1 -name 'mytaximanager-*.dump.age' | wc -l)\" -eq 1
  test \"\$(find objects -type f -name '*.age' | wc -l)\" -eq 3
  test -s objects/.recipients
" || fail "expected one dump, three objects and a recipients record in the tree"
pass "one dump and three objects written"
in_backup "
  test -z \"\$(find /backups /offsite -name '*.tmp' -o -name '*.dump')\"
  find /backups /offsite -path /backups/.state -prune -o -type f ! -name .recipients -print | while IFS= read -r f; do
    test \"\$(head -n 1 \"\$f\")\" = age-encryption.org/v1 || { echo \"not encrypted: \$f\"; exit 1; }
  done
  if grep -rlaF '$canary' /backups /offsite; then exit 1; fi
  if grep -rlaF PGDMP /backups /offsite; then exit 1; fi
" || fail "something readable is on disk"
pass "every file is age cipher-text; no marker, dump magic or temporary file on disk"
in_backup "
  cd /backups && find . -path ./.state -prune -o -type f -exec stat -c '%n %s' {} + | sort >/tmp/local
  cd $offsite && find . -type f -exec stat -c '%n %s' {} + | sort >/tmp/remote
  cmp /tmp/local /tmp/remote
" || fail "the off-site copy differs from the local tree"
pass "the off-site copy mirrors the tree"
backup health >/dev/null || fail "health reports unhealthy right after a successful run"
pass "healthy after a successful run"

step "The archived identity, checked against the live stack"
# docker/verify-backup-identity.sh is what an operator runs against production,
# where a real restore cannot be rehearsed. Exercised here so the tool that
# says "your backups still open" is itself held to saying it truthfully.
identity_check() {
  "$repo/docker/verify-backup-identity.sh" "$@" -- "${compose_args[@]}"
}
identity_check --identity "$identity" >"$work/identity.log" 2>&1 || {
  cat "$work/identity.log" >&2
  fail "the check refused the identity this stack encrypts to"
}
grep -qF "held: $public_key" "$work/identity.log" ||
  fail "the check did not name the recipient it matched"
grep -qE 'entries, [0-9]+ tables with rows' "$work/identity.log" ||
  fail "the check did not read the dump's table of contents"
grep -qE '[0-9]+ bytes' "$work/identity.log" ||
  fail "the check opened no stored object"
if grep -qF "AGE-SECRET-KEY" "$work/identity.log"; then
  fail "the check printed a secret key"
fi
pass "the identity the stack encrypts to opens the dump, its contents and its objects"

# The failure that costs the books: a key that was never this stack's. Caught
# on the recipient, before a byte is decrypted, so it is as loud on a tree of
# unopenable backups as on an empty one.
stranger=$work/age-identity-stranger.txt
docker run --rm --entrypoint age-keygen "$project-backup:verify" >"$stranger" 2>/dev/null
chmod 600 "$stranger"
if identity_check --identity "$stranger" >"$work/stranger.log" 2>&1; then
  cat "$work/stranger.log" >&2
  fail "the check accepted a key this stack never encrypted to"
fi
grep -qF "no identity given matches a recipient" "$work/stranger.log" ||
  fail "a stranger's key was refused for the wrong reason"
pass "a key the stack never encrypted to is refused, and named as such"

# A dump cut short — a full disk, a killed run — opens at the header and is not
# a whole archive. The recipient check cannot see that; reading the whole table
# of contents can.
in_backup "head -c 4096 /backups/mytaximanager-*.dump.age >/backups/mytaximanager-19700101T000000Z.dump.age"
if identity_check --identity "$identity" --dump mytaximanager-19700101T000000Z.dump.age \
  --objects 0 >"$work/truncated.log" 2>&1; then
  cat "$work/truncated.log" >&2
  fail "the check accepted a truncated dump"
fi
in_backup "rm -f /backups/mytaximanager-19700101T000000Z.dump.age"
pass "a truncated dump is refused, not counted as a backup"

step "An object erased from the bucket"
backup rclone deletefile "mtmstore:$bucket/$key_erased"
backup once || fail "the run after an erasure failed"
in_backup "
  test ! -e '/backups/objects/$key_erased.age'
  test -f '/backups/objects-removed/$today/$key_erased.age'
  test ! -e '$offsite/objects/$key_erased.age'
  test -f '$offsite/objects-removed/$today/$key_erased.age'
" || fail "the erased object was not set aside, locally and off-site"
pass "set aside under objects-removed/$today, locally and off-site"
in_backup "
  mv /backups/objects-removed/$today /backups/objects-removed/20200101
  mv $offsite/objects-removed/$today $offsite/objects-removed/20200101
"
backup once || fail "the run after the retention period failed"
in_backup "
  test ! -e /backups/objects-removed/20200101
  test ! -e $offsite/objects-removed/20200101
  test \"\$(find /backups $offsite -name '*.png.age' | wc -l)\" -eq 0
" || fail "an erased object outlived the retention period"
pass "deleted everywhere once past the retention period"

step "A failed dump prunes nothing"
in_backup "
  for stamp in 20200101T000000Z 20200102T000000Z 20200103T000000Z; do
    printf 'age-encryption.org/v1\nold\n' >/backups/mytaximanager-\$stamp.dump.age
    printf 'age-encryption.org/v1\nold\n' >$offsite/mytaximanager-\$stamp.dump.age
  done
"
count_dumps() {
  in_backup "find /backups -maxdepth 1 -name 'mytaximanager-*.dump.age' | wc -l" | tr -d ' '
}
heartbeat() {
  in_backup "stat -c %Y /backups/.state/last-success"
}
before_dumps=$(count_dumps)
before_heartbeat=$(heartbeat)
dc stop db >/dev/null
if backup once; then
  fail "a backup run with the database down reported success"
fi
[[ "$(count_dumps)" = "$before_dumps" ]] || fail "a failed run changed the dumps ($before_dumps before, $(count_dumps) after)"
[[ "$(heartbeat)" = "$before_heartbeat" ]] || fail "a failed run moved the heartbeat"
in_backup "test -z \"\$(find /backups -name '*.tmp')\"" || fail "a failed run left a temporary file"
pass "run failed, $before_dumps dumps untouched, no temporary file, heartbeat unmoved"
dc up --detach --wait db
backup once || fail "the run after the database came back failed"
in_backup "
  test \"\$(find /backups $offsite -name 'mytaximanager-2020*' | wc -l)\" -eq 0
  test \"\$(find /backups -maxdepth 1 -name 'mytaximanager-*.dump.age' | wc -l)\" -eq 4
  test \"\$(find $offsite -maxdepth 1 -name 'mytaximanager-*.dump.age' | wc -l)\" -eq 4
" || fail "retention did not prune the expired dumps after a success"
pass "the next successful run pruned the expired dumps, locally and off-site, and kept the 4 recent"

step "Changing the key"
identity_old=$identity
identity=$work/age-identity-new.txt
docker run --rm --entrypoint age-keygen "$project-backup:verify" >"$identity" 2>/dev/null
chmod 600 "$identity"
write_env "$(docker run --rm -i --entrypoint age-keygen "$project-backup:verify" -y <"$identity")"
backup once || fail "the first run after changing the key failed"
decrypts_with "$identity" /backups/objects || fail "a local object is not encrypted to the new key"
decrypts_with "$identity" "$offsite/objects" || fail "an off-site object is not encrypted to the new key"
opens_none_with "$identity_old" "$offsite/objects" || fail "an off-site object still opens with the old key"
in_backup "cmp /backups/objects/.recipients $offsite/objects/.recipients" ||
  fail "the off-site copy does not record the new recipients"
pass "every object re-encrypted to the new key, locally and off-site; none opens with the old one"

step "A vanished bucket is refused, not mirrored"
backup rclone delete "mtmstore:$bucket"
guard_dumps=$(count_dumps)
for attempt in 1 2; do
  if backup once; then
    fail "run $attempt over an emptied bucket reported success"
  fi
done
[[ "$(count_dumps)" = $((guard_dumps + 1)) ]] ||
  fail "failing runs piled up dumps ($guard_dumps before, $(count_dumps) after two)"
in_backup "
  test \"\$(find /backups/objects -type f -name '*.age' | wc -l)\" -eq 2
  test -z \"\$(find /backups/objects-removed -mindepth 1)\"
  test \"\$(find $offsite/objects -type f -name '*.age' | wc -l)\" -eq 2
" || fail "objects of an emptied bucket were set aside"
pass "two runs failed; nothing set aside, and the second run's dump replaced the first's"

step "The healthcheck"
dc up --detach --no-deps backup
wait_for_health healthy
pass "daemon healthy with a recent success"
dc exec -T backup touch -d "@$(($(date +%s) - 27 * 3600))" /backups/.state/last-success
wait_for_health unhealthy
pass "unhealthy once the last success is 27 hours old"
docker image inspect --format '{{json .Config.Healthcheck.Test}}' "$project-backup:verify" |
  grep -qF '"/usr/local/bin/mtm-backup","health"' || fail "the backup image declares no healthcheck"
pass "the image itself declares that healthcheck"
stop_started=$(date +%s)
dc stop backup >/dev/null 2>&1
stop_seconds=$(($(date +%s) - stop_started))
[[ "$stop_seconds" -lt 8 ]] || fail "the daemon took ${stop_seconds}s to stop: SIGTERM is not reaching it"
dc logs --no-color backup | grep -qF '"event":"backup.interrupted"' || fail "the daemon did not trap SIGTERM"
pass "the daemon traps SIGTERM and stops in ${stop_seconds}s"

step "Destroying the database, the bucket and the local backups"
snapshot >"$work/before.txt"
dc rm --stop --force backup db storage >/dev/null
docker volume rm "${project}_mtm_pgdata" "${project}_mtm_objects" "${project}_backups" >/dev/null
pass "only the off-site copy is left"

step "Restoring from the off-site copy"
# Both identities, as after a real change of key: the older dumps are still
# encrypted to the old one.
"$repo/docker/restore.sh" --identity "$identity_old" --identity "$identity" --from-remote -- "${compose_args[@]}"

step "Checking the restore"
snapshot >"$work/after.txt"
diff -u "$work/before.txt" "$work/after.txt" || fail "restored tables differ from the originals"
pass "$(wc -l <"$work/after.txt" | tr -d ' ') tables, every row identical (count and digest per table)"
[[ "$(psql_owner -c 'SELECT count(*) FROM ledger_entries')" = 2 ]] || fail "ledger entries missing"
pass "ledger_entries: 2 rows"
for pair in "photo:$key_photo:image/jpeg" "invoice:$key_invoice:application/pdf"; do
  IFS=: read -r name key type <<<"$pair"
  expected=$(sha256sum <"$work/objects/$name" | cut -d' ' -f1)
  actual=$(backup rclone cat "mtmstore:$bucket/$key" | sha256sum | cut -d' ' -f1)
  [[ "$expected" = "$actual" ]] || fail "$name differs after restore"
  backup rclone lsjson --stat --metadata "mtmstore:$bucket/$key" | tr -d ' \t\n' |
    grep -qF "\"content-type\":\"$type\"" ||
    fail "$name lost its content type"
  pass "$name restored byte for byte ($(wc -c <"$work/objects/$name" | tr -d ' ') bytes, $type)"
done
[[ -z "$(backup rclone lsf "mtmstore:$bucket/${key_erased%/*}/" --include "${key_erased##*/}")" ]] ||
  fail "the erased object came back"
pass "the erased object stayed erased"

# The application sees a fleet's rows only once its session names that fleet,
# as every request does; the canary entries are the seeded fleet's.
fleet=$(psql_owner -c 'SELECT "fleetId" FROM operations LIMIT 1')
as_app() {
  dc exec -T -e PGPASSWORD="$app_password" -e PGOPTIONS="-c app.fleet_id=$fleet" db \
    psql -X -q -h 127.0.0.1 -U mtm_app -d mytaximanager -At -v ON_ERROR_STOP=1 -c "$1"
}
[[ "$(as_app 'SELECT count(*) FROM ledger_entries')" = 2 ]] || fail "the application role cannot read the ledger"
if as_app 'TRUNCATE ledger_entries' 2>/dev/null; then fail "the application role may truncate the ledger"; fi
if as_app 'UPDATE ledger_entries SET amount = amount + 1' 2>/dev/null; then
  fail "the restored ledger accepts an update"
fi
pass "application role reads the ledger, may not truncate it, and the append-only trigger refuses an update"

step "A failed decryption leaves no partial object"
backup rclone deletefile "mtmstore:$bucket/$key_photo"
in_backup "head -c 300 '/backups/objects/$key_photo.age' >/tmp/cut && cat /tmp/cut >'/backups/objects/$key_photo.age'"
if dc run --rm --no-deps -T --env AGE_IDENTITY_FILE=- restore restore --no-database <"$identity" 2>/dev/null; then
  fail "restoring a damaged object reported success"
fi
[[ -z "$(backup rclone lsf "mtmstore:$bucket/${key_photo%/*}/" --include "${key_photo##*/}")" ]] ||
  fail "the damaged object was left half-restored in the bucket"
pass "the restore failed and removed what it had uploaded"

if dc run --rm --no-deps -T --env AGE_IDENTITY_FILE=- restore restore --no-objects <"$identity" 2>/dev/null; then
  fail "a restore over a populated database was accepted"
fi
pass "a restore over a populated database is refused"

printf '\nBackup and restore round trip: all checks passed.\n'
