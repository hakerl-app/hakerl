#!/usr/bin/env bash
# Hakerl restore (I3, docs/SICHERUNG.md): puts an archive of scripts/backup.sh back.
#
#   ./scripts/restore.sh <archive> [--yes] [--env] [--no-start]
#
# Replaces the database and the attachments of this installation by those of the archive.
# On a server without .env (an empty one) the settings of the archive are used as well.
set -euo pipefail
umask 077

die() {
  echo "Fehler: $*" >&2
  exit 1
}

usage() {
  cat <<'TEXT'
Aufruf: ./scripts/restore.sh <Archiv> [--yes] [--env] [--no-start]

  <Archiv>    Eine Datei hakerl-JJJJ-MM-TT_HHMMSS.tar.gz aus ./scripts/backup.sh.
  --yes       Fragt nicht nach. Für Skripte.
  --env       Übernimmt auch die Datei .env aus dem Archiv. Die bisherige bleibt als
              .env.vor-wiederherstellung-<Zeitpunkt> liegen. Ohne .env am Server geschieht
              das von selbst.
  --no-start  Startet Hakerl danach nicht. Für den Rückweg nach einem Update (docs/UPDATE.md):
              Erst kommen die alten Daten zurück, dann die alte Version.
TEXT
}

ARCHIVE=""
YES="no"
TAKE_ENV="no"
START="yes"
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES="yes" ;;
    --env) TAKE_ENV="yes" ;;
    --no-start) START="no" ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*)
      usage >&2
      die "Unbekannte Option: $1"
      ;;
    *)
      [ -z "$ARCHIVE" ] || die "Nur ein Archiv ist möglich."
      ARCHIVE="$1"
      ;;
  esac
  shift
done
[ -n "$ARCHIVE" ] || {
  usage >&2
  die "Das Archiv fehlt."
}
[ -f "$ARCHIVE" ] || die "Das Archiv gibt es nicht: $ARCHIVE"
ARCHIVE="$(cd "$(dirname "$ARCHIVE")" && pwd)/$(basename "$ARCHIVE")"

cd "$(dirname "$0")/.."
[ -f docker-compose.yml ] || die "docker-compose.yml fehlt. Das Skript gehört in den Ordner scripts von Hakerl."

# On the disk, not in /tmp: that is often memory (Debian 13), and attachments can be large.
WORK="$(mktemp -d "${TMPDIR:-/var/tmp}/hakerl-wiederherstellung.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
tar -C "$WORK" -xzf "$ARCHIVE" MANIFEST db.dump attachments.tar env 2>/dev/null ||
  die "Das ist kein Archiv von Hakerl, oder es ist beschädigt: $ARCHIVE"
[ "$(head -n 1 "$WORK/MANIFEST")" = "hakerl-sicherung 1" ] ||
  die "Das Archiv hat eine Form, die dieses Skript nicht kennt."

echo "Archiv: $ARCHIVE"
sed -n '2,$p' "$WORK/MANIFEST" | sed 's/^/  /'

# The settings. Stored secrets (the API key of the AI, the two-factor sign-in) can only be
# read with the APP_SECRET they were stored with.
secret_of() {
  sed -n 's/^APP_SECRET=//p' "$1" | tail -n 1
}
if [ ! -f .env ]; then
  TAKE_ENV="yes"
# An archive without APP_SECRET holds nothing that was sealed with one: any value fits.
elif [ "$TAKE_ENV" = "no" ] && [ -n "$(secret_of "$WORK/env")" ] &&
  [ "$(secret_of .env)" != "$(secret_of "$WORK/env")" ]; then
  die "In .env steht ein anderes APP_SECRET als im Archiv. Damit wären der KI-Schlüssel und die
Zwei-Faktor-Anmeldung der gesicherten Daten nicht lesbar. Mit --env übernimmt das Skript die
Datei .env aus dem Archiv (die bisherige bleibt als .env.vor-wiederherstellung-<Zeitpunkt> liegen)."
fi

if [ "$YES" != "yes" ]; then
  echo
  echo "Die Wiederherstellung ersetzt alle Daten dieser Installation durch die des Archivs."
  printf 'Fortfahren? Tippe "ja": '
  read -r ANSWER
  [ "$ANSWER" = "ja" ] || die "Abgebrochen. Es wurde nichts geändert."
fi

# A server without .env is an empty one: the settings of the archive start the database.
# Where a .env is, it stays until the archive has proved readable.
if [ ! -f .env ]; then
  cp "$WORK/env" .env
  chmod 600 .env
  TAKE_ENV="done"
  echo "Die Datei .env stammt jetzt aus dem Archiv."
fi

echo "Archiv prüfen ..."
docker compose up -d --wait db >/dev/null 2>"$WORK/db.log" ||
  die "Die Datenbank lässt sich nicht starten. An den Daten wurde nichts geändert.
$(tail -n 3 "$WORK/db.log")"
# Reads the dump once before anything is stopped or dropped: a damaged dump, or one of a newer
# PostgreSQL than the one installed here, must not cost the data that is there.
docker compose exec -T db pg_restore --list <"$WORK/db.dump" >/dev/null 2>"$WORK/dump.log" ||
  die "Die Datenbank-Sicherung im Archiv ist nicht lesbar. An den Daten wurde nichts geändert.
$(tail -n 2 "$WORK/dump.log")"

echo "Dienste anhalten ..."
docker compose stop web api >/dev/null 2>&1 || true

if [ "$TAKE_ENV" = "yes" ]; then
  if cmp -s .env "$WORK/env"; then
    echo "Die Datei .env ist schon die aus dem Archiv."
  else
    # Under a name of its own each time: a second run never overwrites what the first one kept.
    KEPT=".env.vor-wiederherstellung-$(date '+%Y-%m-%d_%H%M%S')"
    cp -p .env "$KEPT"
    cp "$WORK/env" .env
    chmod 600 .env
    echo "Die Datei .env stammt jetzt aus dem Archiv. Die bisherige liegt als $KEPT daneben."
    # The database service takes the new settings.
    docker compose up -d --wait db >/dev/null 2>"$WORK/db.log" ||
      die "Die Datenbank lässt sich mit der .env aus dem Archiv nicht starten. Die bisherige .env liegt als $KEPT daneben.
$(tail -n 3 "$WORK/db.log")"
  fi
fi

echo "Datenbank zurückspielen ..."
docker compose exec -T db sh -c \
  'dropdb --if-exists --force --username="$POSTGRES_USER" "$POSTGRES_DB" &&
   createdb --username="$POSTGRES_USER" "$POSTGRES_DB"' ||
  die "Die Datenbank ließ sich nicht neu anlegen."
# The password of the database is the one in .env from now on. A data volume keeps the
# password of its first start; with the .env of another server the API could not sign in.
docker compose exec -T db sh -c \
  'psql --quiet --username="$POSTGRES_USER" --dbname=postgres -v ON_ERROR_STOP=1 -v role="$POSTGRES_USER" -v pw="$POSTGRES_PASSWORD"' \
  >/dev/null <<'SQL' || die "Das Passwort der Datenbank ließ sich nicht setzen."
ALTER ROLE :"role" PASSWORD :'pw';
SQL
docker compose exec -T db sh -c \
  'pg_restore --no-owner --no-privileges --exit-on-error --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  <"$WORK/db.dump" || die "Die Datenbank ließ sich nicht zurückspielen. Hakerl bleibt angehalten: Die Datenbank ist
unvollständig. Das Archiv noch einmal oder ein anderes Archiv zurückspielen."

echo "Anhänge zurückspielen ..."
docker compose run --rm --no-deps -T --entrypoint sh api -c \
  'find /data/attachments -mindepth 1 -delete && tar -C /data/attachments -xf -' \
  <"$WORK/attachments.tar" >"$WORK/attachments.log" 2>&1 ||
  die "Die Anhänge ließen sich nicht zurückspielen. Hakerl bleibt angehalten. Das Archiv noch einmal
zurückspielen. $(tail -n 3 "$WORK/attachments.log")"

count() {
  docker compose exec -T db sh -c \
    "psql --username=\"\$POSTGRES_USER\" --dbname=\"\$POSTGRES_DB\" -At -c 'select count(*) from $1'" 2>/dev/null || echo "?"
}
SUMMARY="$(count users) Benutzer, $(count projects) Projekte, $(count tasks) Aufgaben"
echo "Die Daten sind zurück: $SUMMARY."

if [ "$START" = "no" ]; then
  echo "Hakerl ist angehalten. Starten: docker compose up -d --wait"
  exit 0
fi

echo "Hakerl starten ..."
# The API applies migrations at its start: an archive of an older version is brought up to date.
docker compose up -d --wait --wait-timeout 300 >/dev/null 2>"$WORK/start.log" ||
  die "Hakerl startet nicht. Die Daten sind zurück; es fehlt nur der Start.
$(grep -v '^ *$' "$WORK/start.log" | tail -n 4)
Häufiger Grund auf einem neuen Server: HAKERL_BIND oder HAKERL_PORT in .env passen nicht zu
diesem Server. Werte prüfen, dann: docker compose up -d --wait
Sonst zeigt den Grund: docker compose logs --tail 100 api"
echo "Wiederherstellung fertig."
