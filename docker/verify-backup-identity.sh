#!/usr/bin/env bash
#
# Answers the one question a tree of backups cannot answer about itself: does
# the identity you kept still open what this stack is writing tonight?
#
#   docker/verify-backup-identity.sh --identity PATH [--identity PATH...]
#                                    [--dump FILE | --all] [--objects N]
#                                    [-- COMPOSE OPTIONS...]
#
#   --identity PATH  an age identity file (secret keys). Repeat it, or put
#                    several keys in one file, when the backups span a change
#                    of key: an older dump may be encrypted to the old one.
#                    `-` reads the keys from standard input instead, which is
#                    how to run this over ssh against a server the identity is
#                    deliberately not on:
#                      ssh host 'cd stack && docker/verify-backup-identity.sh
#                        --identity -' < ~/age-identity.txt
#   --dump FILE      a dump name in the backup directory; the newest by default
#   --all            every dump in the directory, oldest first, instead of one
#   --objects N      how many stored objects to open as a sample (default 3;
#                    0 skips them)
#
# Everything after `--` is handed to every `docker compose` call, for example
# `-- --env-file /path/to/.env`, the same way docker/restore.sh takes it.
#
# What it proves:
#   - every path given is an age identity file, and the public key of at least
#     one of them is a recipient this stack encrypts to — so a dump written
#     tonight opens with what you hold, not only the dumps already written
#   - the dump it checks decrypts and is a whole PostgreSQL archive: pg_restore
#     reads its table of contents end to end, and the ledger's own table, the
#     audit trail and the triggers that keep the ledger append-only are in it
#   - a sample of the stored objects decrypt to something that is not empty
#
# It only reads. It starts nothing and stops nothing, takes no lock and touches
# neither the database nor the bucket: one throwaway container from the backup
# image, the backup tree mounted as the backup service mounts it, and the
# identities on standard input into a memory-backed `/tmp`. Nothing readable is
# written to disk, here or in the container. Safe beside a live stack.
#
# Why a check of its own. `docker/verify-backup-restore.sh` proves the
# machinery, with a key pair it generates for itself; a real restore proves
# everything and destroys the stack it restores over. Neither catches the one
# failure that costs the books — an archived identity that was never the one
# this stack encrypts to. Nothing in a backup run can notice it: encrypting to
# a public key succeeds whoever holds the other half. It stays invisible until
# the night it is the only thing that matters. Run this after a change of key,
# after moving the identity anywhere, and now and then for no reason at all.
#
# Runbook: the operator's, outside this repository.

set -euo pipefail

usage() {
  sed -n '3,31p' "$0" | sed 's/^# \{0,1\}//'
}

identities=()
dump=
all=0
objects=3
compose_args=()

while [[ $# -gt 0 ]]; do
  case $1 in
    --identity)
      identities+=("${2:?--identity needs a path}")
      shift 2
      ;;
    --dump)
      dump=${2:?--dump needs a file name}
      shift 2
      ;;
    --all)
      all=1
      shift
      ;;
    --objects)
      objects=${2:?--objects needs a count}
      shift 2
      ;;
    --)
      shift
      compose_args=("$@")
      break
      ;;
    *)
      usage >&2
      exit 64
      ;;
  esac
done

[[ "${#identities[@]}" -gt 0 ]] || { usage >&2; exit 64; }
[[ -z "$dump" ]] || [[ "$all" -eq 0 ]] || { echo "--dump and --all are exclusive" >&2; exit 64; }
case $objects in
  '' | *[!0-9]*) echo "--objects takes a count" >&2; exit 64 ;;
esac
stdin_keys=
for file in "${identities[@]}"; do
  if [[ "$file" = "-" ]]; then
    # Read once, and held in this process's memory for the two container runs
    # that need it. Never a file: on the host this is most useful against, the
    # identity is the one thing that must not come to rest.
    [[ -z "$stdin_keys" ]] || { echo "--identity - given twice" >&2; exit 64; }
    stdin_keys=$(cat)
    [[ -n "$stdin_keys" ]] || { echo "no identity on standard input" >&2; exit 66; }
  else
    [[ -r "$file" ]] || { echo "cannot read identity: $file" >&2; exit 66; }
  fi
done

pass() {
  printf 'PASS  %s\n' "$*"
}

fail() {
  printf 'FAIL  %s\n' "$*" >&2
  exit 1
}

step() {
  printf '\n--- %s\n' "$*"
}

dc() {
  docker compose "${compose_args[@]}" "$@"
}

# A throwaway container from the backup image: its own service's environment
# and volumes, none of its dependencies, nothing of the running one.
in_backup() {
  dc run --rm --no-deps -T --entrypoint /bin/sh backup -c "$@"
}

# The identities as one stream. `age` and `age-keygen` both take an identity
# file holding several keys, so several `--identity` files concatenate.
keys() {
  for file in "${identities[@]}"; do
    if [[ "$file" = "-" ]]; then
      printf '%s\n' "$stdin_keys"
    else
      cat "$file"
    fi
  done
}

step "The identities"
public_keys=$(keys | dc run --rm --no-deps -T --entrypoint age-keygen backup -y) ||
  fail "not an age identity file: $(printf '%s ' "${identities[@]}")"
count=$(printf '%s\n' "$public_keys" | grep -c .)
pass "$count secret key(s) read, and none of them printed"

step "The recipients this stack encrypts to"
# Read from the service's own environment, not from a `.env` this script guessed
# at: what Compose gives the container is what the next backup will encrypt to.
# shellcheck disable=SC2016 # read by the container's shell, not by this one
recipients=$(in_backup 'printf %s "${AGE_PUBLIC_KEY:-}"' | tr ',' '\n' | tr ' ' '\n' | grep . || true)
[[ -n "$recipients" ]] || fail "the backup service has no AGE_PUBLIC_KEY"

covered=0
while IFS= read -r recipient; do
  if printf '%s\n' "$public_keys" | grep -qxF "$recipient"; then
    pass "held: $recipient"
    covered=$((covered + 1))
  else
    printf '      not held: %s\n' "$recipient"
  fi
done <<EOF
$recipients
EOF
if [[ "$covered" -eq 0 ]]; then
  printf '\n' >&2
  printf 'The identity you gave opens none of the recipients this stack writes to.\n' >&2
  printf 'Every backup it takes from now on is a file nobody can read.\n' >&2
  printf 'You hold:\n%s\n' "$(printf '%s\n' "$public_keys" | sed 's/^/  /')" >&2
  printf 'It encrypts to:\n%s\n' "$(printf '%s\n' "$recipients" | sed 's/^/  /')" >&2
  fail "no identity given matches a recipient"
fi

step "The dumps"
if [[ -n "$dump" ]]; then
  # shellcheck disable=SC2016 # expanded by the container's shell, not by this one
  chosen=$(in_backup 'test -f "/backups/$1" && echo "/backups/$1"' sh "$dump") ||
    fail "no such dump in the backup directory: $dump"
elif [[ "$all" -eq 1 ]]; then
  chosen=$(in_backup 'ls -1 /backups/*.dump.age 2>/dev/null | sort')
else
  chosen=$(in_backup 'ls -1 /backups/*.dump.age 2>/dev/null | sort | tail -1')
fi
[[ -n "$chosen" ]] || fail "the backup directory holds no dump"

# One container for every dump and object: the identity is read once, into a
# memory-backed /tmp, and the archives are decrypted into a pipe. `pg_restore
# --list` walks the whole table of contents, so a dump truncated by a full disk
# is caught here and not on the night it is needed.
# shellcheck disable=SC2016 # expanded by the container's shell, not by this one
report=$(keys | in_backup '
  set -eu
  umask 077
  cat >/tmp/identity
  dumps=$1
  objects=$2
  status=0

  for dump in $dumps; do
    toc=$(age -d -i /tmp/identity "$dump" | pg_restore --list) || {
      echo "unreadable $dump"
      status=1
      continue
    }
    entries=$(printf %s\\n "$toc" | grep -cv "^;" || true)
    tables=$(printf %s\\n "$toc" | grep -c "TABLE DATA" || true)
    triggers=$(printf %s\\n "$toc" | grep -c " TRIGGER " || true)
    missing=
    for table in ledger_entries audit_events users operations; do
      printf %s\\n "$toc" | grep -q "TABLE DATA public $table " || missing="$missing $table"
    done
    if [[ -n "$missing" ]]; then
      echo "incomplete $dump$missing"
      status=1
    else
      echo "dump $dump $entries $tables $triggers"
    fi
  done

  if [[ "$objects" -gt 0 ]]; then
    find /backups/objects -type f -name "*.age" 2>/dev/null | sort | head -n "$objects" |
      while IFS= read -r object; do
        bytes=$(age -d -i /tmp/identity "$object" | wc -c) || bytes=0
        if [[ "$bytes" -gt 0 ]]; then
          echo "object $object $bytes"
        else
          echo "unreadable $object"
        fi
      done
  fi

  rm -f /tmp/identity
  exit "$status"
' sh "$chosen" "$objects") || true

opened=0
while IFS=' ' read -r kind path a b c; do
  case $kind in
    dump)
      pass "$(basename "$path"): $a entries, $b tables with rows, $c triggers"
      opened=$((opened + 1))
      ;;
    object)
      pass "$(basename "$path"): $a bytes"
      ;;
    unreadable)
      fail "does not open with the identity given: $path"
      ;;
    incomplete)
      fail "opens but is missing$( [[ -n "${a:-}" ]] && printf ' %s' "$a" "${b:-}" "${c:-}"): $path"
      ;;
    '') ;;
    *) fail "$kind $path $a $b $c" ;;
  esac
done <<EOF
$report
EOF

[[ "$opened" -gt 0 ]] || fail "no dump was opened"

printf '\nEvery dump checked opens with the identity you hold, and reads as a whole\n'
printf 'PostgreSQL archive. Keep that identity somewhere this server is not.\n'
