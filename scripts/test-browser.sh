#!/usr/bin/env bash
# Runs the browser tests in WebKit (Safari, iPhone) or Firefox. The browser comes from the
# Docker image of Playwright; the app runs on this machine, with a database of its own.
#
#   pnpm build && ./scripts/test-browser.sh webkit
#   ./scripts/test-browser.sh firefox --workers=1 board.spec.ts -g "dragged"
#
# Everything after the browser goes to Playwright. Needs Docker and a local PostgreSQL with a
# role that may create databases (E2E_PG_URL, without a database at its end).
set -euo pipefail

browser="${1:-}"
case "$browser" in
  webkit) offset=10 ;;
  firefox) offset=20 ;;
  *)
    echo "Aufruf: $0 webkit|firefox [Optionen für Playwright]" >&2
    exit 2
    ;;
esac
shift

root="$(cd "$(dirname "$0")/.." && pwd)"
pg_url="${E2E_PG_URL:-postgresql://hakerl:hakerl@localhost:5432}"
database="hakerl_${browser}_e2e"
results="$root/e2e/test-results/$browser"
mkdir -p "$results"

[ -f "$root/apps/api/dist/main.js" ] && [ -f "$root/apps/web/dist/index.html" ] || {
  echo "Zuerst bauen: pnpm build" >&2
  exit 1
}
if ! psql "$pg_url/postgres" -Atc "select 1 from pg_database where datname = '$database'" | grep -q 1; then
  psql "$pg_url/postgres" -qc "create database $database"
fi

export E2E_BROWSER="$browser"
export E2E_PORT=$((4173 + offset)) E2E_API_PORT=$((3100 + offset)) E2E_MICROSOFT_PORT=$((3199 + offset))
export E2E_DATABASE_URL="$pg_url/$database"
export E2E_ATTACHMENTS_DIR="$results/attachments"

pids=()
stop() {
  docker stop --time 2 "hakerl-$browser" >/dev/null 2>&1 || true
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
}
trap stop EXIT

(cd "$root/e2e" && exec node scripts/start-api.mjs) >"$results/api.log" 2>&1 &
pids+=($!)
(cd "$root/apps/web" && API_PROXY_TARGET="http://127.0.0.1:$E2E_API_PORT" exec node node_modules/vite/bin/vite.js \
  preview --host 127.0.0.1 --port "$E2E_PORT" --strictPort) >"$results/web.log" 2>&1 &
pids+=($!)

ready() {
  curl -sf -o /dev/null "http://127.0.0.1:$E2E_API_PORT/api/health" && curl -sf -o /dev/null "http://127.0.0.1:$E2E_PORT/"
}
for _ in $(seq 1 240); do
  ready && break
  sleep 0.5
done
ready || {
  echo "Hakerl startet nicht. Siehe $results/api.log und $results/web.log" >&2
  exit 1
}

version="$(cd "$root/e2e" && node -p "require('@playwright/test/package.json').version")"
docker run --rm --init --name "hakerl-$browser" --network host --ipc host -e HOME=/root \
  -e E2E_BROWSER -e E2E_PORT -e E2E_API_PORT -e E2E_MICROSOFT_PORT -e E2E_DATABASE_URL \
  -v "$root:$root" -w "$root/e2e" "mcr.microsoft.com/playwright:v$version-noble" \
  node node_modules/@playwright/test/cli.js test --output "$results/tests" "$@"
