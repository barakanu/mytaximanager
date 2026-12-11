#!/bin/sh
# Applies migrations as the schema owner, then provisions in one run: it
# (re)grants the application role, writes the fleet's operating terms from the
# compiled OPERATION, and grants the backup role (skipped when
# DATABASE_BACKUP_URL is unset).
set -eu

./node_modules/.bin/prisma migrate deploy
exec node /app/provision.js
