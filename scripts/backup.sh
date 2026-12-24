#!/usr/bin/env bash
# Hakerl backup (I3, docs/SICHERUNG.md): database and attachments in one dated archive.
#
#   ./scripts/backup.sh [--keep-days N] [target folder]
#
# The archive holds a dump of the database, the files attached to tasks, the file .env (with
# APP_SECRET: without it the stored secrets cannot be read after a restore) and a short
# manifest. It is written with mode 600: it contains secrets.
set -euo pipefail
umask 077

die() {
  echo "Fehler: $*" >&2
  exit 1
}

usage() {
  cat <<'TEXT'
Aufruf: ./scripts/backup.sh [--keep-days N] [Zielordner]

  Zielordner     Ordner für die Archive. Vorgabe: backups (im Ordner von Hakerl).
  --keep-days N  Löscht danach Archive im Zielordner, die älter als N Tage sind.
TEXT
}

KEEP_DAYS=""
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --keep-days)
      [ $# -ge 2 ] || die "--keep-days braucht eine Zahl."
      KEEP_DAYS="$2"
      shift 2
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*)
      usage >&2
      die "Unbekannte Option: $1"
      ;;
    *)
      [ -z "$TARGET" ] || die "Nur ein Zielordner ist möglich."
      TARGET="$1"
      shift
      ;;
  esac
done
case "$KEEP_DAYS" in
  "" | *[!0-9]*) [ -z "$KEEP_DAYS" ] || die "--keep-days braucht eine ganze Zahl ab 1." ;;
esac
[ "$KEEP_DAYS" != "0" ] || die "--keep-days braucht eine ganze Zahl ab 1."

# A target given relative to where the command was typed stays there.
START_DIR="$(pwd)"
cd "$(dirname "$0")/.."
[ -f docker-compose.yml ] || die "docker-compose.yml fehlt. Das Skript gehört in den Ordner scripts von Hakerl."
[ -f .env ] || die "Die Datei .env fehlt. Ohne sie läuft Hakerl hier nicht."
TARGET="${TARGET:-backups}"
case "$TARGET" in
  /*) ;;
  *) TARGET="$([ "$TARGET" = "backups" ] && pwd || echo "$START_DIR")/$TARGET" ;;
esac

# What the app shows and watches (I11): one small file next to the status of the update service.
# The container can only read it. A backup never fails because of this file.
RECORD="update/status/backup"
GOOD=""
record() {
  local result="$1" now last_good="" last_size="" file
  now="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  if [ "$result" = "ok" ]; then
    last_good="$now"
    last_size="$(stat -c %s "$ARCHIVE" 2>/dev/null || true)"
  elif [ -f "$RECORD" ]; then
    # A failed run keeps what is known about the last good one.
    last_good="$(sed -n 's/^goodAt=//p' "$RECORD" | tail -n 1)"
    last_size="$(sed -n 's/^goodBytes=//p' "$RECORD" | tail -n 1)"
  fi
  # Readable for the container, unlike the archive.
  (umask 022 && mkdir -p update/status) 2>/dev/null || return 0
  file="$(mktemp update/status/.backup.XXXXXX 2>/dev/null)" || return 0
  {
    printf 'format=1\nresult=%s\nranAt=%s\n' "$result" "$now"
    printf 'goodAt=%s\ngoodBytes=%s\n' "$last_good" "$last_size"
  } >"$file" && chmod 644 "$file" && mv -f "$file" "$RECORD" || rm -f "$file"
}
finish() {
  [ -z "${WORK:-}" ] || rm -rf "$WORK"
  if [ -z "$GOOD" ]; then
    [ -z "$ARCHIVE" ] || rm -f "$ARCHIVE.teil"
    record failed || true
  fi
}

# Set once the archive is being written: a run that ends there (full disk, shutdown) takes its
# half-written file along. Nothing else would ever delete it.
ARCHIVE=""
trap finish EXIT
mkdir -p "$TARGET"

# The working copy lies in the target folder, on the disk the archive goes to: /tmp is often
# memory (Debian 13), and attachments can be large. What an interrupted run left behind
# more than a day ago goes away.
find "$TARGET" -maxdepth 1 -name '.hakerl-sicherung.*' -mmin +1440 -exec rm -rf {} + 2>/dev/null || true
find "$TARGET" -maxdepth 1 -type f -name 'hakerl-*.tar.gz.teil' -mmin +1440 -delete 2>/dev/null || true
WORK="$(mktemp -d "$TARGET/.hakerl-sicherung.XXXXXX")"

echo "Sicherung beginnt: $(date '+%Y-%m-%d %H:%M:%S')"

# The database has to run for the dump; the other services need not. A running database is
# left alone: "up" would restart it when docker-compose.yml or .env changed since its start.
if ! docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  docker compose up -d --wait db >/dev/null 2>&1 ||
    die "Die Datenbank lässt sich nicht starten: docker compose logs db"
fi

# 1. The database, as one consistent snapshot.
docker compose exec -T db sh -c \
  'pg_dump --format=custom --no-owner --no-privileges --username="$POSTGRES_USER" "$POSTGRES_DB"' \
  >"$WORK/db.dump" || die "Die Datenbank ließ sich nicht sichern."
[ -s "$WORK/db.dump" ] || die "Die Sicherung der Datenbank ist leer."
# The dump is read back once: a damaged one is noticed now, not on the day it is needed.
docker compose exec -T db pg_restore --list <"$WORK/db.dump" >/dev/null ||
  die "Die Sicherung der Datenbank lässt sich nicht lesen."

# 2. The attachments, after the database: every file the dump knows of is in the archive.
docker compose run --rm --no-deps -T --entrypoint tar api -C /data/attachments -cf - . \
  >"$WORK/attachments.tar" 2>"$WORK/attachments.log" ||
  die "Die Anhänge ließen sich nicht sichern: $(tail -n 3 "$WORK/attachments.log")"
tar -tf "$WORK/attachments.tar" >/dev/null || die "Die Sicherung der Anhänge lässt sich nicht lesen."

# 3. The settings, with APP_SECRET and the password of the database.
cp .env "$WORK/env"

count() {
  docker compose exec -T db sh -c \
    "psql --username=\"\$POSTGRES_USER\" --dbname=\"\$POSTGRES_DB\" -At -c 'select count(*) from $1'" 2>/dev/null || echo "?"
}
FILES="$(tar -tf "$WORK/attachments.tar" | grep -cv '/$' || true)"
{
  echo "hakerl-sicherung 1"
  echo "erstellt: $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  # The update service names the version that ran: the code is one step ahead by then.
  echo "version: ${HAKERL_BACKUP_VERSION:-$(git describe --tags --always 2>/dev/null || echo unbekannt)}"
  echo "benutzer: $(count users)"
  echo "projekte: $(count projects)"
  echo "aufgaben: $(count tasks)"
  echo "anhaenge-dateien: $FILES"
} >"$WORK/MANIFEST"
rm -f "$WORK/attachments.log"

STAMP="$(date '+%Y-%m-%d_%H%M%S')"
ARCHIVE="$TARGET/hakerl-$STAMP.tar.gz"
tar -C "$WORK" -czf "$ARCHIVE.teil" MANIFEST db.dump attachments.tar env ||
  die "Das Archiv ließ sich nicht schreiben. Oft ist die Platte voll: df -h"
chmod 600 "$ARCHIVE.teil"
# Complete or not there at all: the name appears only when the archive is whole.
mv "$ARCHIVE.teil" "$ARCHIVE"
GOOD=yes
record ok || true

if [ -n "$KEEP_DAYS" ]; then
  find "$TARGET" -maxdepth 1 -type f -name 'hakerl-*.tar.gz' -mtime "+$KEEP_DAYS" -print -delete |
    sed 's/^/Altes Archiv gelöscht: /'
fi

sed 's/^/  /' "$WORK/MANIFEST"
echo "Sicherung fertig: $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"
