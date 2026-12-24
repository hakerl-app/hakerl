#!/usr/bin/env bash
# Prepares a fresh sandbox (or any Debian/Ubuntu machine with a local PostgreSQL cluster)
# for `pnpm test` and `pnpm dev`. Safe to run repeatedly.
#
#   bash scripts/sandbox-setup.sh            PostgreSQL only
#   bash scripts/sandbox-setup.sh --docker   also start the Docker daemon
set -euo pipefail

cluster="$(pg_lsclusters --no-header | awk 'NR==1 {print $1" "$2}')"
if [ -z "$cluster" ]; then
  echo "No local PostgreSQL cluster found. Use: docker compose -f docker-compose.dev.yml up -d" >&2
  exit 1
fi
# shellcheck disable=SC2086
pg_ctlcluster $cluster start 2>/dev/null || true
for _ in $(seq 1 20); do
  pg_isready --quiet && break
  sleep 0.5
done

as_postgres() { su postgres -c "psql -v ON_ERROR_STOP=1 -Atc \"$1\""; }
if [ "$(as_postgres "SELECT 1 FROM pg_roles WHERE rolname = 'hakerl'")" != "1" ]; then
  as_postgres "CREATE ROLE hakerl LOGIN CREATEDB PASSWORD 'hakerl'"
fi
for database in hakerl_dev hakerl_test; do
  if [ "$(as_postgres "SELECT 1 FROM pg_database WHERE datname = '$database'")" != "1" ]; then
    as_postgres "CREATE DATABASE $database OWNER hakerl"
  fi
done
echo "PostgreSQL is ready: postgresql://hakerl:hakerl@localhost:5432/hakerl_dev (and hakerl_test)"

if [ "${1:-}" = "--docker" ] && ! docker info >/dev/null 2>&1; then
  nohup dockerd >/tmp/dockerd.log 2>&1 &
  for _ in $(seq 1 30); do
    docker info >/dev/null 2>&1 && break
    sleep 1
  done
  docker info --format 'Docker {{.ServerVersion}} is ready' || echo "dockerd did not start, see /tmp/dockerd.log" >&2
fi
