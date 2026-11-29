#!/bin/sh
# Completes the web application's standalone bundle after `next build`.
#
#   sh scripts/assemble-standalone.sh [WEB_DIR]    (default: apps/web)
#
# Next traces the server from the repository root, so it lands under
# `apps/web/` inside `.next/standalone`, and the two directories it does not
# trace — `public/` and `.next/static/` — have to be placed beside it. The
# container image, the end-to-end harness and CI all run this one script, so
# the suite serves exactly the tree the image ships.
set -eu

web=${1:-apps/web}
case $web in
  /*) ;;
  *) web=$(cd "$(dirname "$0")/.." && pwd)/$web ;;
esac

bundle=$web/.next/standalone/apps/web
if [ ! -f "$bundle/server.js" ]; then
  echo "assemble-standalone: $bundle/server.js is missing; run \`next build\` first" >&2
  exit 1
fi
if [ ! -d "$web/.next/static" ]; then
  echo "assemble-standalone: $web/.next/static is missing; run \`next build\` first" >&2
  exit 1
fi

# Removed first: `cp -R a b` copies *into* b when b already exists, and a second
# run would otherwise nest the directories.
rm -rf "$bundle/public" "$bundle/.next/static"
mkdir -p "$bundle/.next"
cp -R "$web/public" "$bundle/public"
cp -R "$web/.next/static" "$bundle/.next/static"
