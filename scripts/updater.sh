#!/usr/bin/env bash
# Hakerl update service (I10, docs/UPDATE.md). Runs on the host as root, started by systemd.
#
#   ./scripts/updater.sh run     does what the app asked for: an update, otherwise a check
#   ./scripts/updater.sh check   looks for a new version
#   ./scripts/updater.sh update  installs the newest finished version
#
# The app has no access to Docker or git. It leaves an empty file in update/requests, the only
# folder its container may write to; this script looks at the names there and never at the
# content. What it has to say goes to update/status, which the container can only read.
#
# A version is finished when its heading in CHANGELOG.md carries a date. The commit that wrote
# this date is what gets installed, never whatever main holds at the moment.
set -euo pipefail
umask 022

KEEP_DAYS=60
MIN_FREE_KB=$((3 * 1024 * 1024))
BACKUPS="${HAKERL_UPDATE_BACKUPS:-/var/backups/hakerl-vor-update}"
IMAGES="hakerl-api hakerl-web"

STATE=idle STEP="" ERROR="" CHECKED_AT="" STARTED_AT="" FINISHED_AT=""
CURRENT="" CURRENT_COMMIT="" AVAILABLE="" TARGET="" FROM="" TO=""

say() { echo "$*"; }
now() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }

# The whole status at once: the app never sees half of it.
write_status() {
  local file
  file="$(mktemp update/status/.status.XXXXXX)" || return 1
  {
    echo "format=1"
    echo "state=$STATE"
    echo "step=$STEP"
    echo "error=$ERROR"
    echo "updatedAt=$(now)"
    echo "checkedAt=$CHECKED_AT"
    echo "startedAt=$STARTED_AT"
    echo "finishedAt=$FINISHED_AT"
    echo "current=$CURRENT"
    echo "available=$AVAILABLE"
    echo "from=$FROM"
    echo "to=$TO"
  } >"$file" && chmod 644 "$file" && mv -f "$file" update/status/status
}

read_status() {
  local key value
  [ -f update/status/status ] || return 0
  while IFS='=' read -r key value; do
    case "$key" in
      state) STATE="$value" ;;
      error) ERROR="$value" ;;
      checkedAt) CHECKED_AT="$value" ;;
      startedAt) STARTED_AT="$value" ;;
      finishedAt) FINISHED_AT="$value" ;;
      available) AVAILABLE="$value" ;;
      from) FROM="$value" ;;
      to) TO="$value" ;;
    esac
  done <update/status/status
}

step() {
  STEP="$1"
  say "== $2"
  write_status || true
}

# Ends the run with a code the app has words for.
fail() {
  STATE=failed ERROR="$1" FINISHED_AT="$(now)"
  say "Fehler: $2" >&2
  write_status || true
  trap - EXIT
  exit 1
}

version_at() { git show "$1:package.json" | sed -n 's/^  "version": "\([0-9.]*\)".*/\1/p' | head -n 1; }

# Whether version $1 is newer than version $2.
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]; }

# The newest commit that dated the version it carries.
find_release() {
  local commit version
  for commit in $(git log -20 --format=%H -G'^## [0-9.]+ .* [0-9]{4}$' origin/main -- CHANGELOG.md); do
    version="$(version_at "$commit")"
    if [ -n "$version" ] &&
      git show "$commit:CHANGELOG.md" | grep -E "^## ${version//./\\.} .* [0-9]{4}\$" >/dev/null; then
      echo "$commit"
      return 0
    fi
  done
  return 1
}

# Sets CURRENT, AVAILABLE and TARGET. Returns 1 when GitHub cannot be asked.
look() {
  local notes
  CURRENT_COMMIT="$(git rev-parse HEAD)"
  CURRENT="$(version_at HEAD)"
  TARGET=""
  GIT_TERMINAL_PROMPT=0 timeout 300 git fetch --quiet origin main || return 1
  CHECKED_AT="$(now)"
  AVAILABLE=""
  TARGET="$(find_release)" || TARGET=""
  notes="$(mktemp update/status/.notes.XXXXXX)"
  if [ -n "$TARGET" ] && newer "$(version_at "$TARGET")" "$CURRENT"; then
    AVAILABLE="$(version_at "$TARGET")"
    # What is new: everything above the heading of the version that runs, at most 500 lines.
    git show "$TARGET:CHANGELOG.md" |
      awk -v current="$CURRENT" '/^## /{ if ($2 == current) done = 1; on = 1 } on && !done && n < 500 { print; n++ }' >"$notes"
  else
    TARGET=""
  fi
  chmod 644 "$notes"
  mv -f "$notes" update/status/changelog.md
}

check() {
  # The result of the last update stays readable until the next one.
  local before="$STATE"
  if look; then
    # A failed check is over once one worked; a failed update still is one.
    if [ "$before" != "done" ] && { [ "$before" != failed ] || [ "$ERROR" = FETCH ]; }; then
      STATE=idle ERROR=""
    fi
    say "Läuft: ${CURRENT:-unbekannt}. Neu: ${AVAILABLE:-nichts}."
  else
    say "Fehler: GitHub ist nicht erreichbar, oder der Schlüssel des Servers gilt nicht." >&2
    if [ "$before" = failed ] && [ "$ERROR" != FETCH ]; then return 0; fi
    STATE=failed ERROR=FETCH STARTED_AT="" FINISHED_AT="$(now)"
  fi
}

# The images and the code from before; the containers are not touched here.
code_back() {
  local image
  for image in $IMAGES; do
    if docker image inspect "$image:vor-update" >/dev/null 2>&1; then
      docker tag "$image:vor-update" "$image:local"
    fi
  done
  git checkout --quiet --force -B main "$CURRENT_COMMIT"
}

update() {
  local image free archive
  STATE=running ERROR="" STARTED_AT="$(now)" FINISHED_AT="" TO=""
  step check "Prüfen"
  if ! look; then
    fail FETCH "GitHub ist nicht erreichbar, oder der Schlüssel des Servers gilt nicht."
  fi
  FROM="$CURRENT" TO="$AVAILABLE"
  if [ -z "$TARGET" ]; then
    STATE=idle STEP="" STARTED_AT=""
    say "Es gibt keine neue Version."
    return 0
  fi
  say "Von $FROM auf $TO ($TARGET)"
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    fail LOCAL_CHANGES "Dateien von Hakerl wurden am Server geändert: git status"
  fi
  if ! git merge-base --is-ancestor HEAD origin/main ||
    ! git merge-base --is-ancestor main origin/main; then
    fail LOCAL_CHANGES "Am Server gibt es eigene Commits: git log origin/main..main"
  fi
  free="$(df --output=avail -k "$(docker info --format '{{.DockerRootDir}}')" | tail -n 1)"
  if [ "$free" -lt "$MIN_FREE_KB" ]; then
    fail DISK "Zu wenig Platz: Für den Bau sind 3 GB nötig (df -h)."
  fi

  # The running images under a second name: the way back needs neither a build nor the network.
  for image in $IMAGES; do
    docker tag "$image:local" "$image:vor-update"
  done
  mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"
  echo "$CURRENT_COMMIT" >"$BACKUPS/version"

  step build "Neue Version bauen, Hakerl läuft weiter"
  if ! git checkout --quiet -B main "$TARGET"; then
    code_back || true
    fail LOCAL_CHANGES "Die neue Version ließ sich nicht auschecken."
  fi
  if ! { docker compose pull --quiet db && docker compose build --pull; }; then
    code_back
    fail BUILD "Der Bau ist fehlgeschlagen. Hakerl läuft unverändert weiter."
  fi

  # Right before the change, not before the build: what is entered meanwhile is in it.
  step backup "Sicherung"
  if ! HAKERL_BACKUP_VERSION="$FROM" ./scripts/backup.sh --keep-days "$KEEP_DAYS" "$BACKUPS"; then
    code_back
    fail BACKUP "Die Sicherung ist fehlgeschlagen. Hakerl läuft unverändert weiter."
  fi
  archive="$(find "$BACKUPS" -maxdepth 1 -type f -name 'hakerl-*.tar.gz' | sort | tail -n 1)"

  step switch "Auf die neue Version wechseln"
  if ! docker compose up -d --wait --wait-timeout 900; then
    docker compose logs --tail 60 api || true
    step rollback "Die neue Version startet nicht: zurück auf $FROM"
    docker compose stop web api || true
    if code_back && ./scripts/restore.sh "$archive" --yes --no-start &&
      docker compose up -d --wait --wait-timeout 900; then
      fail ROLLED_BACK "Version $TO startet nicht. Hakerl läuft wieder mit $FROM und den Daten der Sicherung."
    fi
    fail ROLLBACK_FAILED "Auch der Rückweg ist fehlgeschlagen. Sicherung: $archive. Anleitung: docs/UPDATE.md"
  fi

  # The service itself may have changed with the new version.
  ./scripts/setup-updater.sh --refresh || true
  CURRENT="$TO" AVAILABLE=""
  : >update/status/changelog.md
  STATE="done" STEP="" FINISHED_AT="$(now)"
  write_status || true
  say "Fertig: Hakerl läuft mit Version $TO."
  # Only now: this can take minutes, and nobody has to wait for it.
  timeout 1800 docker image prune -f >/dev/null || true
  timeout 1800 docker builder prune -f >/dev/null || true
}

interrupted() {
  if [ "$STATE" = running ]; then
    STATE=failed ERROR=INTERRUPTED FINISHED_AT="$(now)"
    write_status || true
  fi
}

main() {
  local wanted="${1:-}" code
  case "$wanted" in
    run | check | update) ;;
    *)
      echo "Aufruf: ./scripts/updater.sh run | check | update" >&2
      exit 2
      ;;
  esac
  cd "$(dirname "$0")/.."
  mkdir -p update/requests update/status
  # One run at a time. "flock -o" keeps the lock out of what this script starts: git tidies up
  # in the background and would hold it long after the end.
  if [ -z "${HAKERL_UPDATER_LOCKED:-}" ]; then
    code=0
    HAKERL_UPDATER_LOCKED=yes flock -n -o -E 75 update/lock ./scripts/updater.sh "$wanted" || code=$?
    [ "$code" != 75 ] || echo "Fehler: Es läuft schon ein Update oder eine Prüfung." >&2
    exit "$code"
  fi
  read_status
  if [ "$wanted" = run ]; then
    wanted=check
    if [ -e update/requests/update ] || [ -L update/requests/update ]; then
      wanted=update
      # Told before the request goes away: the app never sees neither of the two.
      STATE=running STEP=check ERROR="" STARTED_AT="$(now)" FINISHED_AT="" FROM="" TO=""
      write_status || true
    fi
    # Whatever lies there, without following anything out of the folder.
    find update/requests -mindepth 1 -delete
  fi
  trap interrupted EXIT
  "$wanted"
  write_status
  trap - EXIT
}

# Read as a whole before it runs: an update replaces this very file.
main "$@"
exit
