#!/bin/sh
# shellcheck shell=busybox
#
# Encrypted backups of the ledger and of its photographs, and their restore.
#
# The backup image's entrypoint, run by BusyBox ash under tini. Backup and
# restore live in one file so that a restore reads the tree with exactly the
# conventions that wrote it.
#
#   daemon                 back up whenever the last success is older than
#                          BACKUP_INTERVAL_HOURS (the compose service)
#   once                   one run; the exit status is the verdict
#   health                 exit 0 while the last success is recent (HEALTHCHECK)
#   fetch                  copy the off-site tree (BACKUP_REMOTE) into /backups
#   restore [options]      decrypt into an empty database and into the bucket
#   rclone ARGS...         rclone with the object store configured as `mtmstore:`
#
# The tree, every file in it age-encrypted to AGE_PUBLIC_KEY:
#
#   mytaximanager-<UTC stamp>.dump.age    pg_dump, custom format
#   objects/<key>.age                     one per object in the bucket
#   objects/.recipients                   fingerprint of the recipients every
#                                         object above is encrypted to
#   objects-removed/<YYYYMMDD>/<key>.age  gone from the bucket that day; deleted
#                                         once older than the retention period
#   .state/                               run lock, last-success heartbeat, and
#                                         the progress of a re-encryption
#
# A copy of the heartbeat also goes to BACKUP_STATUS_DIR when it is set and
# writable: a volume of its own, which the application mounts read-only.
#
# Nothing readable is ever written: every dump and object is streamed straight
# into age, into a `.tmp` file renamed only once complete. The runbook is the
# operator's, outside this repository.

set -eu
set -f
# A pipeline's status must be its first failure. Without it `pg_dump | age`
# reports age's success over pg_dump's death, and a truncated dump is kept as a
# good one.
if ! (set -o pipefail) 2>/dev/null; then
  printf '{"at":"%s","service":"backup","level":"error","event":"backup.shell.pipefail_unsupported"}\n' \
    "$(date -u +%FT%TZ)" >&2
  exit 1
fi
set -o pipefail
umask 077
export LC_ALL=C

BACKUP_DIR=${BACKUP_DIR:-/backups}
STATE_DIR=$BACKUP_DIR/.state
HEARTBEAT=$STATE_DIR/last-success
OBJECTS_DIR=$BACKUP_DIR/objects
RECIPIENTS_NAME=.recipients
RECIPIENTS_FILE=$OBJECTS_DIR/$RECIPIENTS_NAME
REMOVED_DIR=$BACKUP_DIR/objects-removed
DUMP_PATTERN='^mytaximanager-[0-9]\{8\}T[0-9]\{6\}Z\.dump\.age$'

BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS:-${RETENTION_DAYS:-14}}
BACKUP_KEEP_MIN=${BACKUP_KEEP_MIN:-7}
BACKUP_INTERVAL_HOURS=${BACKUP_INTERVAL_HOURS:-24}
BACKUP_RETRY_MINUTES=${BACKUP_RETRY_MINUTES:-60}
BACKUP_MAX_AGE_HOURS=${BACKUP_MAX_AGE_HOURS:-26}
BACKUP_VANISHED_MAX_PERCENT=${BACKUP_VANISHED_MAX_PERCENT:-10}
BACKUP_REMOTE=${BACKUP_REMOTE:-}
BACKUP_REMOTE=${BACKUP_REMOTE%/}
# Dead-man switch, self-hosted Healthchecks style: `<url>/start` when a run begins,
# `<url>` when it succeeds, `<url>/fail` when it fails. Optional.
BACKUP_HEALTHCHECK_URL=${BACKUP_HEALTHCHECK_URL:-}
BACKUP_HEALTHCHECK_URL=${BACKUP_HEALTHCHECK_URL%/}
STORAGE_BUCKET=${STORAGE_BUCKET:-}

export PGHOST="${PGHOST:-db}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-mtm}"
export PGDATABASE="${PGDATABASE:-mytaximanager}"

# rclone takes its whole configuration from the environment: the object store
# below, and the off-site remote from whatever RCLONE_CONFIG_<NAME>_* the
# operator sets. No config file is read or written.
export RCLONE_CONFIG="${RCLONE_CONFIG:-/notfound}"
export RCLONE_USE_JSON_LOG="${RCLONE_USE_JSON_LOG:-true}"
export RCLONE_LOG_LEVEL="${RCLONE_LOG_LEVEL:-NOTICE}"
export RCLONE_CONFIG_MTMSTORE_TYPE=s3
export RCLONE_CONFIG_MTMSTORE_PROVIDER=Other
export RCLONE_CONFIG_MTMSTORE_ENV_AUTH=false
export RCLONE_CONFIG_MTMSTORE_FORCE_PATH_STYLE=true
export RCLONE_CONFIG_MTMSTORE_ENDPOINT="${STORAGE_ENDPOINT:-http://storage:9000}"
export RCLONE_CONFIG_MTMSTORE_REGION="${STORAGE_REGION:-us-east-1}"
export RCLONE_CONFIG_MTMSTORE_ACCESS_KEY_ID="${STORAGE_ACCESS_KEY:-}"
export RCLONE_CONFIG_MTMSTORE_SECRET_ACCESS_KEY="${STORAGE_SECRET_KEY:-}"

# ---------------------------------------------------------------------------
# Logging: one JSON object per line, the shape the app and the worker use.
# ---------------------------------------------------------------------------

json_escape() {
  printf '%s' "$1" |
    tr '\t\r' '  ' |
    tr -d '\000-\010\013-\037' |
    sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' |
    awk 'NR > 1 { printf "\\n" } { printf "%s", $0 }'
}

# log LEVEL EVENT [KEY VALUE]...  Whole numbers are written as JSON numbers.
log() {
  _level=$1
  _line="{\"at\":\"$(date -u +%FT%TZ)\",\"service\":\"backup\",\"level\":\"$_level\",\"event\":\"$2\""
  shift 2
  while [ $# -ge 2 ]; do
    case $2 in
      '' | *[!0-9]* | 0?*) _line="$_line,\"$1\":\"$(json_escape "$2")\"" ;;
      *) _line="$_line,\"$1\":$2" ;;
    esac
    shift 2
  done
  if [ "$_level" = info ]; then
    printf '%s}\n' "$_line"
  else
    printf '%s}\n' "$_line" >&2
  fi
}

# The last lines a failing tool wrote, for the log line that reports it.
detail() {
  cat "$@" 2>/dev/null | tail -c 2000 || true
}

fatal() {
  log error "$@"
  exit 1
}

# ---------------------------------------------------------------------------
# Signals, temporary files, the lock.
# ---------------------------------------------------------------------------

CURRENT_TMP=
WORK=

cleanup() {
  if [ -n "$CURRENT_TMP" ]; then rm -f "$CURRENT_TMP"; fi
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  CURRENT_TMP=
  WORK=
}

# tini forwards the stop signal to the whole process group, so pg_dump, age and
# rclone are already dying when this runs: only the half-written file is left
# to remove.
on_signal() {
  cleanup
  log warn backup.interrupted signal "$1"
  exit $((128 + $2))
}

trap 'on_signal TERM 15' TERM
trap 'on_signal INT 2' INT
trap 'on_signal HUP 1' HUP
trap cleanup EXIT

acquire_lock() {
  # The image runs as uid 10001. A tree written by an older, root-run image is
  # not writable until it is handed over, and saying so beats "permission denied".
  if ! mkdir -p "$STATE_DIR" 2>/dev/null || [ ! -w "$STATE_DIR" ] ||
    { [ -e "$STATE_DIR/lock" ] && [ ! -w "$STATE_DIR/lock" ]; }; then
    log error backup.dir.unwritable dir "$BACKUP_DIR" uid "$(id -u)" \
      hint "on the host: chown -R $(id -u):$(id -g) <BACKUP_DIR>"
    return 1
  fi
  exec 9>"$STATE_DIR/lock" || return 1
  if ! flock -n 9; then
    log error backup.busy hint "another backup, fetch or restore holds $STATE_DIR/lock"
    exec 9>&-
    return 1
  fi
}

release_lock() {
  exec 9>&-
}

new_workdir() {
  WORK=$(mktemp -d) || return 1
}

# ---------------------------------------------------------------------------
# Configuration checks.
# ---------------------------------------------------------------------------

require_whole() {
  case $2 in
    '' | *[!0-9]*) fatal backup.config.invalid variable "$1" reason "not a whole number" ;;
  esac
  if [ "$2" -lt "${3:-0}" ]; then
    fatal backup.config.invalid variable "$1" reason "must be at least ${3:-0}"
  fi
}

check_settings() {
  require_whole BACKUP_RETENTION_DAYS "$BACKUP_RETENTION_DAYS" 1
  require_whole BACKUP_KEEP_MIN "$BACKUP_KEEP_MIN" 1
  require_whole BACKUP_INTERVAL_HOURS "$BACKUP_INTERVAL_HOURS" 1
  require_whole BACKUP_RETRY_MINUTES "$BACKUP_RETRY_MINUTES" 1
  require_whole BACKUP_MAX_AGE_HOURS "$BACKUP_MAX_AGE_HOURS" 1
  require_whole BACKUP_VANISHED_MAX_PERCENT "$BACKUP_VANISHED_MAX_PERCENT" 0
}

# AGE_PUBLIC_KEY holds one or more recipients, separated by spaces or commas —
# a second one being, say, a key kept offline by a partner.
recipients() {
  printf '%s\n' "${AGE_PUBLIC_KEY:-}" | tr -s ', ' '\n' | sed '/^$/d'
}

encrypt_to() {
  _out=$1
  set --
  for _recipient in $(recipients); do
    set -- "$@" -r "$_recipient"
  done
  age "$@" -o "$_out"
}

# Which recipients a file was encrypted to cannot be read back from it, and an
# age file's size does not depend on its key. So the tree records it: the
# fingerprint of the sorted recipient list, beside the objects it describes.
recipients_fingerprint() {
  recipients | sort -u | sha256sum | cut -d ' ' -f 1
}

# Tells the dead-man switch, when there is one. Never fails the run: a ping
# that cannot be delivered is what the switch exists to notice.
ping_healthcheck() {
  if [ -z "$BACKUP_HEALTHCHECK_URL" ]; then return 0; fi
  _ping_url=$BACKUP_HEALTHCHECK_URL
  if [ -n "$1" ]; then _ping_url=$_ping_url/$1; fi
  if ! wget -q -T 10 -O /dev/null --post-data "${2:-}" "$_ping_url" </dev/null 2>/dev/null; then
    log warn backup.healthcheck.ping_failed signal "${1:-success}"
  fi
}

# Fatal rather than a failed run: without a working recipient no backup can
# ever succeed, and a container that exits says so louder than a log line.
check_recipients() {
  if [ -z "$(recipients)" ]; then
    fatal backup.age.key_missing hint "set AGE_PUBLIC_KEY to an age1… recipient"
  fi
  for _recipient in $(recipients); do
    case $_recipient in
      age1*[!0-9a-z]* | age1) fatal backup.age.key_invalid hint "AGE_PUBLIC_KEY must hold age1… recipients" ;;
      age1*) ;;
      *) fatal backup.age.key_invalid hint "AGE_PUBLIC_KEY must hold age1… recipients" ;;
    esac
  done
  if ! printf '' | encrypt_to /dev/null 2>/dev/null; then
    fatal backup.age.key_invalid hint "age refused AGE_PUBLIC_KEY"
  fi
}

# ---------------------------------------------------------------------------
# Helpers over lists: sorted, one path per line, compared with comm.
# ---------------------------------------------------------------------------

count_lines() {
  _n=$(wc -l <"$1")
  echo $((_n))
}

# `rclone lsf` into a sorted file. A missing bucket or directory is an empty
# listing (exit 3); anything else is a failure.
list_remote() {
  _status=0
  rclone lsf "$@" >"$WORK/list.raw" 2>"$WORK/list.err" || _status=$?
  case $_status in
    0) ;;
    3) : >"$WORK/list.raw" ;;
    *)
      cat "$WORK/list.err" >&2
      return 1
      ;;
  esac
  sort -u "$WORK/list.raw"
}

# Backed-up keys under a directory of `<key>.age` files.
list_backed_up() {
  if [ ! -d "$1" ]; then return 0; fi
  (cd "$1" && find . -type f -name '*.age') | sed -e 's|^\./||' -e 's|\.age$||' | sort -u
}

# Seconds since the epoch, N days ago, as YYYYMMDDHHMMSS.
cutoff_stamp() {
  date -u -d "@$(($(date -u +%s) - BACKUP_RETENTION_DAYS * 86400))" +%Y%m%d%H%M%S
}

# Dump names on stdin; prints those to delete: past the retention period and
# not among the BACKUP_KEEP_MIN newest. A failing night therefore never costs
# the last good dumps, however long it goes on.
expired_dumps() {
  _cutoff=$1
  sed -n "/$DUMP_PATTERN/p" | sort -r | {
    _seen=0
    while IFS= read -r _name; do
      _seen=$((_seen + 1))
      if [ "$_seen" -le "$BACKUP_KEEP_MIN" ]; then continue; fi
      _digits=$(printf '%s' "$_name" | tr -cd '0-9')
      if [ "$_digits" -lt "$_cutoff" ]; then printf '%s\n' "$_name"; fi
    done
  }
}

# Day directory names on stdin; prints those older than the retention period.
expired_days() {
  _cutoff_day=$(printf '%s' "$1" | cut -c1-8)
  sed -e 's|/$||' | sed -n '/^[0-9]\{8\}$/p' | {
    while IFS= read -r _day; do
      if [ "$_day" -lt "$_cutoff_day" ]; then printf '%s\n' "$_day"; fi
    done
  }
}

# Content type a restored object is served with. The store hands this back on
# every download, so it has to be right; the application mints keys whose
# extension names the type, from the domain's table of accepted types
# (`ACCEPTED` in packages/domain/src/attachments.ts). This is a copy of that
# table, because the image has no Node; `scripts/backup-entrypoint.test.mjs`
# holds it to the domain's, both ways.
content_type() {
  case $1 in
    *.[jJ][pP][gG] | *.[jJ][pP][eE][gG]) echo image/jpeg ;;
    *.[pP][nN][gG]) echo image/png ;;
    *.[wW][eE][bB][pP]) echo image/webp ;;
    *.[hH][eE][iI][cC]) echo image/heic ;;
    *.[pP][dD][fF]) echo application/pdf ;;
    *) echo application/octet-stream ;;
  esac
}

# ---------------------------------------------------------------------------
# One backup run.
# ---------------------------------------------------------------------------

DUMP_FILE=
OBJECT_COUNT=0

clear_leftovers() {
  mkdir -p "$OBJECTS_DIR" "$REMOVED_DIR" || return 1
  # A run killed outright (SIGKILL, power) leaves a `.tmp` behind. It is
  # cipher-text, but it is not a backup either.
  find "$BACKUP_DIR" -type f -name '*.tmp' -exec rm -f {} + || return 1
  # Plaintext dumps from before encryption was streamed.
  _plain=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump' | wc -l)
  if [ "$_plain" -gt 0 ]; then
    find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump' -exec rm -f {} + || return 1
    log warn backup.plaintext.removed files "$_plain"
  fi
}

stamp_epoch() {
  printf '%s\n' "$1" | sed -n 's/^mytaximanager-\([0-9]\{4\}\)\([0-9]\{2\}\)\([0-9]\{2\}\)T\([0-9]\{2\}\)\([0-9]\{2\}\)\([0-9]\{2\}\)Z\.dump\.age$/\1-\2-\3 \4:\5:\6/p' |
    { read -r _when && date -u -d "$_when" +%s; }
}

# A run that dumped and then failed further on retries within the hour, and
# nothing is pruned after a failure. Left alone, a store that stays unreachable
# would add a dump every hour until the disk is full. So a new dump replaces the
# ones written since the last successful run, within the last interval: the
# same night's backup, taken again — never a dump a successful run recorded.
supersede_unrecorded_dumps() {
  _floor=$(($(date +%s) - BACKUP_INTERVAL_HOURS * 3600))
  if [ -f "$HEARTBEAT" ] && [ "$(stat -c %Y "$HEARTBEAT")" -gt "$_floor" ]; then
    _floor=$(stat -c %Y "$HEARTBEAT")
  fi
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump.age' | sed 's|.*/||' |
    sed -n "/$DUMP_PATTERN/p" >"$WORK/dumps.list"
  while IFS= read -r _name; do
    if [ "$_name" = "$DUMP_FILE" ]; then continue; fi
    _epoch=$(stamp_epoch "$_name") || continue
    if [ "$_epoch" -gt "$_floor" ]; then
      rm -f "$BACKUP_DIR/$_name"
      log info backup.database.superseded file "$_name" by "$DUMP_FILE"
    fi
  done <"$WORK/dumps.list"
}

backup_database() {
  _started=$(date +%s)
  _stamp=$(date -u +%Y%m%dT%H%M%SZ)
  while [ -e "$BACKUP_DIR/mytaximanager-$_stamp.dump.age" ]; do
    sleep 1
    _stamp=$(date -u +%Y%m%dT%H%M%SZ)
  done
  _final=$BACKUP_DIR/mytaximanager-$_stamp.dump.age
  CURRENT_TMP=$_final.tmp
  if pg_dump --format=custom --no-password 2>"$WORK/pg_dump.err" |
    encrypt_to "$CURRENT_TMP" 2>"$WORK/age.err" &&
    [ -s "$CURRENT_TMP" ] &&
    mv -f "$CURRENT_TMP" "$_final"; then
    CURRENT_TMP=
    DUMP_FILE=${_final##*/}
    log info backup.database.done file "$DUMP_FILE" bytes "$(stat -c %s "$_final")" \
      seconds $(($(date +%s) - _started))
    supersede_unrecorded_dumps
    return 0
  fi
  rm -f "$CURRENT_TMP"
  CURRENT_TMP=
  log error backup.database.failed detail "$(detail "$WORK/pg_dump.err" "$WORK/age.err")"
  return 1
}

backup_objects() {
  if [ -z "$STORAGE_BUCKET" ]; then
    log warn backup.objects.skipped reason "STORAGE_BUCKET is not set"
    return 0
  fi
  _started=$(date +%s)
  if ! list_remote -R --files-only "mtmstore:$STORAGE_BUCKET" >"$WORK/bucket.all"; then
    log error backup.objects.list_failed bucket "$STORAGE_BUCKET"
    return 1
  fi
  # A key naming a parent directory would write outside the tree. The
  # application never mints one; refuse it rather than follow it.
  _unsafe_key='(^|/)\.\.?(/|$)|^/|//'
  sed -E -n "\\#$_unsafe_key#p" "$WORK/bucket.all" >"$WORK/unsafe.list"
  sed -E "\\#$_unsafe_key#d" "$WORK/bucket.all" >"$WORK/bucket.list"
  list_backed_up "$OBJECTS_DIR" >"$WORK/backed.list" || return 1
  comm -23 "$WORK/bucket.list" "$WORK/backed.list" >"$WORK/new.list"
  comm -13 "$WORK/bucket.list" "$WORK/backed.list" >"$WORK/vanished.list"

  # A tree encrypted to other recipients than AGE_PUBLIC_KEY names — the key was
  # changed, or the tree predates the record — is copied from the bucket again,
  # every object, so that retiring the old identity cannot strand one. Progress
  # is kept in .state, so an interrupted re-encryption resumes where it stopped.
  _fingerprint=$(recipients_fingerprint)
  _recorded=$(cat "$RECIPIENTS_FILE" 2>/dev/null || true)
  _rekey=0
  _progress=$STATE_DIR/rekey-$_fingerprint
  find "$STATE_DIR" -maxdepth 1 -type f -name 'rekey-*' ! -name "rekey-$_fingerprint" -exec rm -f {} + ||
    return 1
  if [ "$_recorded" != "$_fingerprint" ]; then
    _rekey=1
    touch "$_progress" || return 1
    sort -u "$_progress" >"$WORK/rekeyed.list"
    comm -23 "$WORK/bucket.list" "$WORK/rekeyed.list" >"$WORK/new.list"
    if [ -s "$WORK/backed.list" ]; then
      log info backup.objects.rekey reason "$([ -n "$_recorded" ] && echo recipients_changed || echo unrecorded)" \
        to_copy "$(count_lines "$WORK/new.list")"
    fi
  fi

  _listed=$(count_lines "$WORK/bucket.list")
  _backed=$(count_lines "$WORK/backed.list")
  _unsafe=$(count_lines "$WORK/unsafe.list")
  _vanished=$(count_lines "$WORK/vanished.list")
  _copied=0
  _failed=0

  if [ "$_unsafe" -gt 0 ]; then
    log error backup.objects.key_unsafe count "$_unsafe" example "$(head -n 1 "$WORK/unsafe.list")"
    _failed=$((_failed + _unsafe))
  fi

  # Objects are written once and never changed, so a key already in the tree
  # is already backed up.
  while IFS= read -r _key; do
    _dest=$OBJECTS_DIR/$_key.age
    CURRENT_TMP=$_dest.tmp
    if mkdir -p "${_dest%/*}" &&
      rclone cat "mtmstore:$STORAGE_BUCKET/$_key" </dev/null 2>>"$WORK/cat.err" |
      encrypt_to "$CURRENT_TMP" 2>>"$WORK/cat.err" &&
      mv -f "$CURRENT_TMP" "$_dest"; then
      _copied=$((_copied + 1))
      if [ "$_rekey" -eq 1 ]; then printf '%s\n' "$_key" >>"$_progress"; fi
    else
      rm -f "$CURRENT_TMP"
      _failed=$((_failed + 1))
      log error backup.objects.copy_failed key "$_key" detail "$(detail "$WORK/cat.err")"
      : >"$WORK/cat.err"
    fi
    CURRENT_TMP=
  done <"$WORK/new.list"

  # An object gone from the bucket was erased or anonymised on purpose, and
  # the erasure has to reach the backups too — but not at once, and not
  # wholesale. Its copy is set aside under today's date and deleted after the
  # retention period. An empty bucket, or a large share vanishing in one night,
  # is a lost volume rather than an erasure: nothing is set aside, and the run
  # fails so the healthcheck says so.
  _refused=0
  if [ "$_vanished" -gt 0 ]; then
    if [ "$_listed" -eq 0 ] ||
      { [ "$_vanished" -gt 10 ] && [ $((_vanished * 100)) -gt $((_backed * BACKUP_VANISHED_MAX_PERCENT)) ]; }; then
      _refused=1
      log error backup.objects.vanished_refused vanished "$_vanished" backed_up "$_backed" \
        listed "$_listed" max_percent "$BACKUP_VANISHED_MAX_PERCENT" \
        hint "check the bucket; if the removal is intended, rerun once with BACKUP_VANISHED_MAX_PERCENT=100"
    else
      _day=$(date -u +%Y%m%d)
      while IFS= read -r _key; do
        _aside=$REMOVED_DIR/$_day/$_key.age
        if mkdir -p "${_aside%/*}" && mv -f "$OBJECTS_DIR/$_key.age" "$_aside"; then
          :
        else
          _failed=$((_failed + 1))
        fi
      done <"$WORK/vanished.list"
      find "$OBJECTS_DIR" -mindepth 1 -depth -type d -empty -exec rmdir {} \; 2>/dev/null || true
    fi
  fi

  OBJECT_COUNT=$(list_backed_up "$OBJECTS_DIR" | wc -l)
  OBJECT_COUNT=$((OBJECT_COUNT))
  if [ "$_failed" -gt 0 ] || [ "$_refused" -gt 0 ]; then
    log error backup.objects.failed listed "$_listed" copied "$_copied" vanished "$_vanished" failed "$_failed"
    return 1
  fi
  if [ "$_rekey" -eq 1 ]; then
    # Only now, with every object in the bucket written to these recipients.
    if ! { printf '%s\n' "$_fingerprint" >"$RECIPIENTS_FILE.tmp" && mv -f "$RECIPIENTS_FILE.tmp" "$RECIPIENTS_FILE"; }; then
      log error backup.objects.recipients_unrecorded
      return 1
    fi
    rm -f "$_progress"
    if [ -s "$WORK/backed.list" ]; then log info backup.objects.rekeyed objects "$OBJECT_COUNT"; fi
  fi
  log info backup.objects.done listed "$_listed" copied "$_copied" set_aside "$_vanished" \
    seconds $(($(date +%s) - _started))
}

prune_local() {
  # Deleting the old only once the new is durably on disk.
  sync
  _cutoff=$(cutoff_stamp)
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump.age' | sed 's|.*/||' |
    expired_dumps "$_cutoff" >"$WORK/expired-dumps.list" || return 1
  while IFS= read -r _name; do
    rm -f "$BACKUP_DIR/$_name" || return 1
    log info backup.pruned file "$_name"
  done <"$WORK/expired-dumps.list"
  find "$REMOVED_DIR" -mindepth 1 -maxdepth 1 -type d | sed 's|.*/||' |
    expired_days "$_cutoff" >"$WORK/expired-days.list" || return 1
  while IFS= read -r _day; do
    rm -rf "${REMOVED_DIR:?}/$_day" || return 1
    log info backup.pruned removed_objects_of "$_day"
  done <"$WORK/expired-days.list"
}

# The off-site copy is additive, and it never takes its deletions from this
# host. A host whose disk was replaced has an almost empty tree; mirroring it
# would erase the one copy that survived. So files are copied up, the remote is
# pruned by the same date rules as here, and an object is deleted there only
# once this tree has set it aside as erased.
offsite_sync() {
  if [ -z "$BACKUP_REMOTE" ]; then return 0; fi
  _started=$(date +%s)
  # By size, which is cheap on every backend and right for a tree whose files
  # are written once — but blind to a change of key, which leaves every size as
  # it was. The recipients record settles that below.
  if ! rclone copy "$BACKUP_DIR" "$BACKUP_REMOTE" --size-only \
    --exclude '/.state/**' --exclude '*.tmp' --exclude "/objects/$RECIPIENTS_NAME" </dev/null; then
    log error backup.offsite.copy_failed remote "${BACKUP_REMOTE%%:*}"
    return 1
  fi
  # The remote's objects were encrypted to other recipients than this tree's:
  # copy every object over again, whatever its size, then record the new ones
  # there — last, so an interrupted copy is redone rather than trusted.
  _local_recipients=$(cat "$RECIPIENTS_FILE" 2>/dev/null || true)
  _remote_recipients=$(rclone cat "$BACKUP_REMOTE/objects/$RECIPIENTS_NAME" </dev/null 2>/dev/null || true)
  if [ -n "$_local_recipients" ] && [ "$_local_recipients" != "$_remote_recipients" ]; then
    if ! rclone copy "$OBJECTS_DIR" "$BACKUP_REMOTE/objects" --ignore-times \
      --exclude "/$RECIPIENTS_NAME" --exclude '*.tmp' </dev/null ||
      ! rclone copyto "$RECIPIENTS_FILE" "$BACKUP_REMOTE/objects/$RECIPIENTS_NAME" --ignore-times </dev/null; then
      log error backup.offsite.rekey_failed remote "${BACKUP_REMOTE%%:*}"
      return 1
    fi
    log info backup.offsite.rekeyed remote "${BACKUP_REMOTE%%:*}"
  fi

  list_backed_up "$REMOVED_DIR" | sed 's|^[0-9]\{8\}/||' | sed 's|$|.age|' | sort -u >"$WORK/removed.list" ||
    return 1
  list_remote -R --files-only "$BACKUP_REMOTE/objects" >"$WORK/remote-objects.list" || return 1
  comm -12 "$WORK/removed.list" "$WORK/remote-objects.list" >"$WORK/erase.list"
  _erased=$(count_lines "$WORK/erase.list")
  if [ "$_erased" -gt 0 ] &&
    ! rclone delete "$BACKUP_REMOTE/objects" --files-from-raw "$WORK/erase.list" </dev/null; then
    log error backup.offsite.erase_failed count "$_erased"
    return 1
  fi

  _cutoff=$(cutoff_stamp)
  list_remote --files-only --max-depth 1 "$BACKUP_REMOTE" | expired_dumps "$_cutoff" >"$WORK/remote-expired.list" ||
    return 1
  while IFS= read -r _name; do
    rclone deletefile "$BACKUP_REMOTE/$_name" </dev/null || return 1
  done <"$WORK/remote-expired.list"
  list_remote --dirs-only --max-depth 1 "$BACKUP_REMOTE/objects-removed" |
    expired_days "$_cutoff" >"$WORK/remote-expired-days.list" || return 1
  while IFS= read -r _day; do
    rclone purge "$BACKUP_REMOTE/objects-removed/$_day" </dev/null || return 1
  done <"$WORK/remote-expired-days.list"

  log info backup.offsite.done remote "${BACKUP_REMOTE%%:*}" erased "$_erased" \
    pruned_dumps "$(count_lines "$WORK/remote-expired.list")" seconds $(($(date +%s) - _started))
}

record_success() {
  _bytes=$(stat -c %s "$BACKUP_DIR/$DUMP_FILE" 2>/dev/null) || _bytes=0
  printf '{"at":"%s","dump":"%s","objects":%s,"bytes":%s}\n' "$(date -u +%FT%TZ)" "$DUMP_FILE" \
    "$OBJECT_COUNT" "$_bytes" >"$HEARTBEAT.tmp" && mv -f "$HEARTBEAT.tmp" "$HEARTBEAT" || return 1
  publish_status
}

# A copy of the heartbeat where the application reads it: the operator's
# console shows the last backup from it, through a volume the application
# mounts read-only. A courtesy: a status directory that is absent or not
# writable never fails a run.
publish_status() {
  [ -n "${BACKUP_STATUS_DIR:-}" ] && [ -d "$BACKUP_STATUS_DIR" ] && [ -w "$BACKUP_STATUS_DIR" ] ||
    return 0
  { cp "$HEARTBEAT" "$BACKUP_STATUS_DIR/last-success.tmp" &&
    chmod 0644 "$BACKUP_STATUS_DIR/last-success.tmp" &&
    mv -f "$BACKUP_STATUS_DIR/last-success.tmp" "$BACKUP_STATUS_DIR/last-success"; } 2>/dev/null ||
    log warn backup.status.unwritten dir "$BACKUP_STATUS_DIR"
  return 0
}

run_backup() {
  _run_started=$(date +%s)
  DUMP_FILE=
  OBJECT_COUNT=0
  acquire_lock || return 1
  ping_healthcheck start
  if new_workdir &&
    clear_leftovers &&
    backup_database &&
    backup_objects &&
    prune_local &&
    offsite_sync &&
    record_success; then
    _verdict=0
    log info backup.done file "$DUMP_FILE" objects "$OBJECT_COUNT" seconds $(($(date +%s) - _run_started))
    ping_healthcheck "" "dump $DUMP_FILE, $OBJECT_COUNT objects"
  else
    _verdict=1
    # Nothing is pruned after a failure: the old backups are what is left.
    log error backup.failed seconds $(($(date +%s) - _run_started))
    ping_healthcheck fail "backup.failed; see the backup service's log"
  fi
  cleanup
  release_lock
  return "$_verdict"
}

# ---------------------------------------------------------------------------
# Commands.
# ---------------------------------------------------------------------------

pause() {
  sleep "$1" &
  wait $!
}

seconds_until_due() {
  _last=0
  if [ -f "$HEARTBEAT" ]; then _last=$(stat -c %Y "$HEARTBEAT"); fi
  echo $((_last + BACKUP_INTERVAL_HOURS * 3600 - $(date +%s)))
}

cmd_daemon() {
  check_settings
  check_recipients
  log info backup.daemon.started interval_hours "$BACKUP_INTERVAL_HOURS" \
    retention_days "$BACKUP_RETENTION_DAYS" keep_min "$BACKUP_KEEP_MIN" \
    offsite "$([ -n "$BACKUP_REMOTE" ] && echo "${BACKUP_REMOTE%%:*}" || echo none)"
  while :; do
    _wait=$(seconds_until_due)
    if [ "$_wait" -gt 0 ]; then
      log info backup.next in_seconds "$_wait"
      pause "$_wait"
      continue
    fi
    if ! run_backup; then
      log warn backup.retry in_seconds $((BACKUP_RETRY_MINUTES * 60))
      pause $((BACKUP_RETRY_MINUTES * 60))
    fi
  done
}

cmd_once() {
  check_settings
  check_recipients
  if run_backup; then exit 0; fi
  exit 1
}

cmd_health() {
  require_whole BACKUP_MAX_AGE_HOURS "$BACKUP_MAX_AGE_HOURS" 1
  if [ -f "$HEARTBEAT" ] &&
    [ -n "$(find "$HEARTBEAT" -mmin "-$((BACKUP_MAX_AGE_HOURS * 60))")" ]; then
    exit 0
  fi
  echo "no successful backup in the last ${BACKUP_MAX_AGE_HOURS}h"
  exit 1
}

cmd_fetch() {
  if [ -z "$BACKUP_REMOTE" ]; then
    fatal restore.fetch.unconfigured hint "set BACKUP_REMOTE and its RCLONE_CONFIG_* variables"
  fi
  acquire_lock || exit 1
  mkdir -p "$BACKUP_DIR"
  if ! rclone copy "$BACKUP_REMOTE" "$BACKUP_DIR" --size-only \
    --exclude '/.state/**' --exclude '*.tmp' --exclude "/objects/$RECIPIENTS_NAME" </dev/null; then
    fatal restore.fetch.failed remote "${BACKUP_REMOTE%%:*}"
  fi
  # Same-sized files encrypted to another key are not the same files: when the
  # remote records other recipients than this tree, take every object again.
  _remote_recipients=$(rclone cat "$BACKUP_REMOTE/objects/$RECIPIENTS_NAME" </dev/null 2>/dev/null || true)
  _local_recipients=$(cat "$RECIPIENTS_FILE" 2>/dev/null || true)
  if [ -n "$_remote_recipients" ] && [ "$_remote_recipients" != "$_local_recipients" ]; then
    mkdir -p "$OBJECTS_DIR"
    if ! rclone copy "$BACKUP_REMOTE/objects" "$OBJECTS_DIR" --ignore-times \
      --exclude "/$RECIPIENTS_NAME" --exclude '*.tmp' </dev/null; then
      fatal restore.fetch.failed remote "${BACKUP_REMOTE%%:*}" step objects
    fi
    printf '%s\n' "$_remote_recipients" >"$RECIPIENTS_FILE"
  fi
  release_lock
  log info restore.fetch.done remote "${BACKUP_REMOTE%%:*}" \
    dumps "$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump.age' | wc -l)" \
    objects "$(find "$OBJECTS_DIR" -type f -name '*.age' 2>/dev/null | wc -l)"
}

wait_for_database() {
  _tries=0
  until pg_isready --quiet; do
    _tries=$((_tries + 1))
    if [ "$_tries" -ge 60 ]; then return 1; fi
    sleep 1
  done
}

restore_database() {
  if [ -n "$1" ]; then
    case $1 in
      */*) fatal restore.database.dump_invalid hint "--dump takes a file name inside the backup directory" ;;
    esac
    _dump=$BACKUP_DIR/$1
  else
    _name=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'mytaximanager-*.dump.age' | sed 's|.*/||' |
      sed -n "/$DUMP_PATTERN/p" | sort -r | head -n 1)
    _dump=$BACKUP_DIR/$_name
    if [ -z "$_name" ]; then fatal restore.database.no_dump dir "$BACKUP_DIR"; fi
  fi
  if [ ! -f "$_dump" ]; then fatal restore.database.no_dump file "${_dump##*/}"; fi
  if ! wait_for_database; then fatal restore.database.unreachable host "$PGHOST"; fi

  # A restore goes into an empty database, never over one. Rows written since
  # the dump would be lost silently, and the ledger has no second copy of them.
  _relations=$(psql -X -At -v ON_ERROR_STOP=1 -c \
    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'")
  if [ "$_relations" != 0 ]; then
    fatal restore.database.not_empty database "$PGDATABASE" relations "$_relations" \
      hint "restore into a fresh database volume; see the operator's backup runbook"
  fi

  _started=$(date +%s)
  # Owners and grants are not restored: the migrate service runs next and
  # grants the application role exactly what provisioning allows, whatever
  # roles the dumped cluster had.
  if ! age -d -i "$AGE_IDENTITY_FILE" "$_dump" 2>"$WORK/age.err" |
    pg_restore --exit-on-error --single-transaction --no-owner --no-privileges \
      --dbname="$PGDATABASE" 2>"$WORK/pg_restore.err"; then
    fatal restore.database.failed file "${_dump##*/}" detail "$(detail "$WORK/age.err" "$WORK/pg_restore.err")"
  fi
  _tables=$(psql -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
  log info restore.database.done file "${_dump##*/}" tables "$_tables" seconds $(($(date +%s) - _started))
}

restore_objects() {
  if [ -z "$STORAGE_BUCKET" ]; then fatal restore.objects.unconfigured hint "set STORAGE_BUCKET"; fi
  _started=$(date +%s)
  if ! rclone mkdir "mtmstore:$STORAGE_BUCKET" </dev/null; then
    fatal restore.objects.bucket_failed bucket "$STORAGE_BUCKET"
  fi
  list_remote -R --files-only "mtmstore:$STORAGE_BUCKET" >"$WORK/bucket.list" ||
    fatal restore.objects.list_failed bucket "$STORAGE_BUCKET"
  list_backed_up "$OBJECTS_DIR" >"$WORK/backed.list"
  comm -23 "$WORK/backed.list" "$WORK/bucket.list" >"$WORK/todo.list"
  _restored=0
  _failed=0
  # An object already in the bucket is left alone, so an interrupted restore
  # can simply be run again.
  while IFS= read -r _key; do
    if age -d -i "$AGE_IDENTITY_FILE" "$OBJECTS_DIR/$_key.age" 2>"$WORK/age.err" |
      rclone rcat --header-upload "Content-Type: $(content_type "$_key")" \
        "mtmstore:$STORAGE_BUCKET/$_key" 2>"$WORK/rcat.err"; then
      _restored=$((_restored + 1))
    else
      _failed=$((_failed + 1))
      # A decrypt that fails part-way still ends the stream, and rclone uploads
      # whatever it received — nothing at all, for a wrong identity. Left in the
      # bucket, that object would be "already present" to every later run, and
      # the photograph would never come back.
      _partial=removed
      if ! rclone deletefile "mtmstore:$STORAGE_BUCKET/$_key" </dev/null 2>/dev/null; then
        _partial=none_or_undeletable
      fi
      log error restore.objects.copy_failed key "$_key" partial "$_partial" \
        detail "$(detail "$WORK/age.err" "$WORK/rcat.err")"
    fi
  done <"$WORK/todo.list"
  if [ "$_failed" -gt 0 ]; then
    fatal restore.objects.failed restored "$_restored" failed "$_failed"
  fi
  log info restore.objects.done restored "$_restored" \
    already_present $(($(count_lines "$WORK/backed.list") - _restored)) seconds $(($(date +%s) - _started))
}

cmd_restore() {
  _dump_name=
  _database=1
  _objects=1
  while [ $# -gt 0 ]; do
    case $1 in
      --dump)
        [ $# -ge 2 ] || fatal restore.usage hint "--dump needs a file name"
        _dump_name=$2
        shift 2
        ;;
      --no-database)
        _database=0
        shift
        ;;
      --no-objects)
        _objects=0
        shift
        ;;
      *) fatal restore.usage unknown "$1" ;;
    esac
  done
  new_workdir || exit 1
  # `-`: the identities arrive on standard input (docker/restore.sh), and are
  # kept in the work directory — a tmpfs in compose — until the restore ends.
  # A file may hold several identities, one per line: every key the backups
  # were ever encrypted to, across a change of key.
  if [ "${AGE_IDENTITY_FILE:-}" = "-" ]; then
    AGE_IDENTITY_FILE=$WORK/identity
    cat >"$AGE_IDENTITY_FILE"
  fi
  if [ -z "${AGE_IDENTITY_FILE:-}" ] || [ ! -r "$AGE_IDENTITY_FILE" ] ||
    ! grep -qE '^AGE-(SECRET-KEY|PLUGIN)-' "$AGE_IDENTITY_FILE"; then
    fatal restore.age.identity_missing \
      hint "pipe the age identities in with AGE_IDENTITY_FILE=-, or mount a file and set AGE_IDENTITY_FILE to its path"
  fi
  acquire_lock || exit 1
  if [ "$_database" -eq 1 ]; then restore_database "$_dump_name"; fi
  if [ "$_objects" -eq 1 ]; then restore_objects; fi
  cleanup
  release_lock
  log info restore.done
}

usage() {
  sed -n '4,20p' "$0" | sed 's/^# \{0,1\}//'
}

command=${1:-daemon}
if [ $# -gt 0 ]; then shift; fi
case $command in
  daemon) cmd_daemon ;;
  once) cmd_once ;;
  health) cmd_health ;;
  fetch) cmd_fetch ;;
  restore) cmd_restore "$@" ;;
  rclone)
    set +f
    exec rclone "$@"
    ;;
  help | -h | --help) usage ;;
  *)
    usage >&2
    exit 64
    ;;
esac
