#!/usr/bin/env bash
#
# The backup and restore drill, in the local environment.
#
#   scripts/backup-drill.sh [--no-build] [--keep]
#
#   --no-build  use images already tagged <project>-{migrate,backup}:verify
#   --keep      leave the project and its volumes up afterwards, for a look
#
# `docker/verify-backup-restore.sh` is the drill; this is the entry point that
# makes it safe to run where somebody's data lives. Ten to twenty minutes on a
# cold cache (it builds the migrate and backup images), a few with `--no-build`.
# Needs Docker with the compose plugin, and nothing else — no `.env`, no
# database of yours, no port published.
#
# The whole drill happens inside one Compose project: its own database volume,
# its own bucket, its own backup tree, its own network, all named after the
# project and all destroyed on the way out (`compose down --volumes`, and
# `docker volume rm` on three of them by name). The project name is therefore
# the only thing standing between the drill and the stack whose books matter —
# `mytaximanager`, or `mytaximanager-dev`, or whatever else the local environment runs.
#
# So the name is held to the same rule that decides which databases a fixture
# may empty: `isFixtureDisposable` in scripts/test-database-url.ts, `test` or
# `e2e` as one of the name's underscore-separated words. One decision, made in
# one place, for everything in the local environment that destroys a database.
#
# Override with MTM_VERIFY_PROJECT to run two drills side by side; the name has
# to pass the same rule.

set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
project=${MTM_VERIFY_PROJECT:-mtm_drill_e2e}

if ! command -v docker >/dev/null 2>&1; then
  echo "The drill needs Docker with the compose plugin; \`docker\` is not on PATH." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "The drill needs Docker's compose plugin (\`docker compose version\` failed)." >&2
  exit 1
fi

# The project, read as the database it holds. `isFixtureDisposable` takes a
# connection string, so it is asked about one.
disposable=$(
  # shellcheck disable=SC2016 # `${project}` is a JavaScript template, expanded by node
  cd "$repo" && node --input-type=module -e '
    import { isFixtureDisposable } from "./scripts/test-database-url.ts";
    const project = process.argv[1];
    process.stdout.write(
      isFixtureDisposable(`postgresql://drill@127.0.0.1:5432/${project}`) ? "yes" : "no",
    );
  ' "$project"
)
if [[ "$disposable" != "yes" ]]; then
  cat >&2 <<EOF
Refusing to run the drill in the Compose project "$project".

The drill destroys everything in its project: the database volume, the object
store, the local backup tree. A project name that is not marked disposable is
one a local environment may be using for real — "mytaximanager" is production's,
"mytaximanager-dev" is the development stack's.

Marked disposable means \`test\` or \`e2e\` as one of the name's
underscore-separated words (scripts/test-database-url.ts, isFixtureDisposable),
which is the same rule the test and end-to-end fixtures use before they empty a
database. Leave MTM_VERIFY_PROJECT unset for the default, or set it to something
like mtm_drill_e2e_2.
EOF
  exit 1
fi

echo "Drill project: $project (disposable; everything in it is destroyed afterwards)"
export MTM_VERIFY_PROJECT=$project
exec "$repo/docker/verify-backup-restore.sh" "$@"
