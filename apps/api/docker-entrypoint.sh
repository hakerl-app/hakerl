#!/bin/sh
# Applies pending database migrations, then replaces itself with the server process.
# "docker compose exec api pnpm cli <command>" does not pass through this script.
set -eu

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "entrypoint: applying database migrations"
  ./node_modules/.bin/prisma migrate deploy
fi

exec "$@"
