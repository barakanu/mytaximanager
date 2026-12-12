#!/usr/bin/env bash
#
# Restores the production stack from its encrypted backups.
#
#   docker/restore.sh --identity PATH [--identity PATH...] [--dump FILE]
#                     [--from-remote] [--no-objects | --no-database] [--start]
#                     [-- COMPOSE OPTIONS...]
#
#   --identity PATH  an age identity file (secret keys). Repeat it, or put
#                    several keys in one file, when the backups span a change
#                    of key: an older dump may be encrypted to the old one
#   --dump FILE      a dump name in the backup directory; the newest by default
#   --from-remote    first copy the off-site tree (BACKUP_REMOTE) into it
#   --no-objects     restore the database only
#   --no-database    restore the objects only, into the bucket as it stands
#   --start          bring the whole stack up once the restore has succeeded
#
# Everything after `--` is handed to every `docker compose` call, for example
# `-- --project-name mtm-rehearsal --env-file rehearsal.env`, which is how the
# restore drill points it at its throwaway stack. Without it the usual compose
# defaults apply (the compose file, any `docker-compose.override.yml` and the
# `.env` of this checkout).
#
# In order: refuse while the app or the worker runs; stop the backup service;
# start the database and the object store; optionally fetch the off-site copy;
# decrypt the dump into the database — which must be empty — and the objects
# into the bucket; then run the migrate service, which applies any migration
# newer than the dump and gives the application and backup roles back their
# grants.
#
# The decrypting runs in the `restore` service (docker-compose.yml, profile
# `restore`): the backup image, holding the owner's credentials the nightly
# backup does not have. The identities reach it on standard input and live in
# its memory-backed /tmp for the length of the restore; they are never mounted
# or copied onto a disk, and their files may stay readable by you alone.
#
# Runbook: the operator's, outside this repository.

set -euo pipefail

usage() {
  sed -n '3,37p' "$0" | sed 's/^# \{0,1\}//'
}

identities=()
restore_args=()
from_remote=0
start=0
compose_args=()

while [[ $# -gt 0 ]]; do
  case $1 in
    --identity)
      identities+=("${2:?--identity needs a path}")
      shift 2
      ;;
    --dump)
      restore_args+=(--dump "${2:?--dump needs a file name}")
      shift 2
      ;;
    --from-remote)
      from_remote=1
      shift
      ;;
    --no-objects)
      restore_args+=(--no-objects)
      shift
      ;;
    --no-database)
      restore_args+=(--no-database)
      shift
      ;;
    --start)
      start=1
      shift
      ;;
    --)
      shift
      compose_args=("$@")
      break
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 64
      ;;
  esac
done

say() {
  printf '\n==> %s\n' "$*"
}

compose() {
  docker compose ${compose_args[@]+"${compose_args[@]}"} "$@"
}

if [[ "${#identities[@]}" -eq 0 ]]; then
  echo "restore: --identity must name at least one age identity file" >&2
  exit 64
fi
for identity in "${identities[@]}"; do
  if [[ ! -r "$identity" ]]; then
    echo "restore: cannot read the identity file $identity" >&2
    exit 64
  fi
done

# Every identity, one file after the other. A newline between them, so a file
# without a final one does not run its last key into the next file's first.
identity_stream() {
  local identity
  for identity in "${identities[@]}"; do
    cat "$identity"
    printf '\n'
  done
}

running=$(compose ps --status running --services)
for service in app worker; do
  if grep -qx "$service" <<<"$running"; then
    echo "restore: '$service' is running. Stop it first: docker compose stop app worker" >&2
    exit 1
  fi
done

say "Stopping the backup service, so it cannot back up a half-restored stack"
compose stop backup

say "Starting the database and the object store"
compose up --detach --wait db storage

if [[ "$from_remote" -eq 1 ]]; then
  say "Copying the off-site backups into the backup directory"
  compose run --rm --no-deps restore fetch
fi

say "Decrypting the backups into the database and the bucket"
identity_stream | compose run --rm --no-deps -T \
  --env AGE_IDENTITY_FILE=- \
  restore restore ${restore_args[@]+"${restore_args[@]}"}

say "Migrating and granting the application and backup roles"
compose run --rm --no-deps migrate

if [[ "$start" -eq 1 ]]; then
  say "Starting the stack"
  compose up --detach
else
  say "Restored. Check the figures, then start the stack: docker compose up -d"
fi
say "If the dump is older than the last erasure, re-apply the erasures before starting: see the operator's backup runbook"
