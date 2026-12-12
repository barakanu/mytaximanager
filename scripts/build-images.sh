#!/usr/bin/env bash
#
# Builds the four production images, in the local environment.
#
#   scripts/build-images.sh [TARGET...]     default: runner worker migrate backup
#
# The same four targets CI builds, in the same order and on one builder: `runner`
# computes the shared `deps` and `build` stages and the three that follow take
# them from the local cache, so the whole thing is a few COPYs after the first.
#
# It proves what only a build can: that the Dockerfile still builds, that
# `.dockerignore` did not exclude something the build needs, and that a change to
# a stage did not break the stage under it. Nothing is pushed and nothing is run.
#
# Needs Docker. Ten to twenty minutes cold, under a minute warm.

set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
targets=("$@")
if [[ ${#targets[@]} -eq 0 ]]; then
  targets=(runner worker migrate backup)
fi

if ! docker version >/dev/null 2>&1; then
  echo "Building the images needs Docker; \`docker version\` failed." >&2
  exit 1
fi

# The commit the footer names: the build context has no `.git`, so it arrives as
# a build argument here exactly as CI passes `github.sha`.
sha=$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)

for target in "${targets[@]}"; do
  printf '\n--- %s\n' "$target"
  docker build \
    --file "$repo/Dockerfile" \
    --target "$target" \
    --build-arg "MTM_GIT_SHA=$sha" \
    --tag "mtm-images-local-$target:build" \
    "$repo"
done

printf '\nBuilt: %s\n' "${targets[*]}"
