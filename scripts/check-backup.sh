#!/usr/bin/env bash
# Plays backup and restore through against the running installation (I3). For CI and for a
# trial on a test system; never for a system with real data: the installation is torn down
# with its volumes and its .env, and comes back from the archive alone.
#
#   ./scripts/check-backup.sh --destroy-this-installation
#
# Needs curl, jq, sha256sum and openssl on the host. The system must be up (docker compose up -d).
set -euo pipefail
umask 077

die() {
  echo "Fehler: $*" >&2
  exit 1
}

[ "${1:-}" = "--destroy-this-installation" ] ||
  die "Dieser Test löscht die Installation und spielt sie aus einer Sicherung zurück.
Nur auf einem Testsystem starten: ./scripts/check-backup.sh --destroy-this-installation"

cd "$(dirname "$0")/.."
[ -f .env ] || die "Die Datei .env fehlt."
for tool in curl jq sha256sum openssl; do
  command -v "$tool" >/dev/null || die "Das Programm $tool fehlt."
done

PORT="$(sed -n 's/^HAKERL_PORT=//p' .env | tail -n 1)"
BASE="http://localhost:${PORT:-8080}/api"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
JAR="$WORK/cookies"

# call <method> <path> [curl options]: an API request with the session; prints the body.
call() {
  local method="$1" path="$2"
  shift 2
  curl --fail-with-body --silent --show-error --cookie "$JAR" --cookie-jar "$JAR" \
    --header "x-hakerl-request: 1" --request "$method" "$@" "$BASE$path"
}
json() {
  call "$1" "$2" --header "content-type: application/json" --data "$3"
}

echo "1. Konto, Projekt, Aufgabe und Anhang anlegen ..."
EMAIL="sicherung-probe-$(date +%s)@hakerl.example"
FIRST="$(docker compose exec -T api pnpm cli admin:create --email "$EMAIL" --name "Sicherung Probe" |
  sed -n 's/^Vorläufiges Passwort: //p' | tr -d '\r')"
[ -n "$FIRST" ] || die "Der Admin ließ sich nicht anlegen."
PASSWORD="Probe-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
json POST /auth/login "$(jq -n --arg e "$EMAIL" --arg p "$FIRST" '{email:$e,password:$p}')" >/dev/null
json POST /auth/password \
  "$(jq -n --arg c "$FIRST" --arg n "$PASSWORD" '{currentPassword:$c,newPassword:$n}')" >/dev/null
# Changing the password ends the other sessions; this signs in with the new one.
json POST /auth/login "$(jq -n --arg e "$EMAIL" --arg p "$PASSWORD" '{email:$e,password:$p}')" >/dev/null
PROJECT="$(json POST /projects '{"name":"Sicherung Probe","visibility":"PRIVATE"}' | jq -r .id)"
TASK="$(json POST "/projects/$PROJECT/tasks" '{"title":"Kommt nach der Wiederherstellung zurück"}' | jq -r .id)"
head -c 200000 /dev/urandom | od -An -tx1 >"$WORK/anhang.txt"
ATTACHMENT="$(call POST "/tasks/$TASK/attachments?name=Anhang%20Probe.txt" \
  --header "content-type: text/plain" --data-binary "@$WORK/anhang.txt" |
  jq -r '.attachments[] | select(.name == "Anhang Probe.txt") | .id')"
[ -n "$ATTACHMENT" ] || die "Der Anhang ließ sich nicht hochladen."
SUM="$(sha256sum <"$WORK/anhang.txt")"

echo "2. Sicherung anlegen ..."
./scripts/backup.sh "$WORK/sicherung" | sed 's/^/   /'
ARCHIVE="$(ls "$WORK"/sicherung/hakerl-*.tar.gz)"

echo "3. Nach der Sicherung etwas ändern: Das darf später nicht mehr da sein ..."
LATER="$(json POST "/projects/$PROJECT/tasks" '{"title":"Nach der Sicherung angelegt"}' | jq -r .id)"

echo "4. Installation samt Daten und .env entfernen ..."
docker compose down --volumes >/dev/null 2>&1
rm -f .env

echo "5. Wiederherstellen ..."
./scripts/restore.sh "$ARCHIVE" --yes | sed 's/^/   /'

echo "6. Prüfen ..."
rm -f "$JAR"
json POST /auth/login "$(jq -n --arg e "$EMAIL" --arg p "$PASSWORD" '{email:$e,password:$p}')" >/dev/null ||
  die "Die Anmeldung nach der Wiederherstellung scheitert."
[ "$(call GET "/tasks/$TASK" | jq -r .title)" = "Kommt nach der Wiederherstellung zurück" ] ||
  die "Die Aufgabe fehlt nach der Wiederherstellung."
[ "$(call GET "/attachments/$ATTACHMENT/file" | sha256sum)" = "$SUM" ] ||
  die "Der Anhang hat nach der Wiederherstellung einen anderen Inhalt."
STATUS="$(curl --silent --output /dev/null --write-out '%{http_code}' --cookie "$JAR" "$BASE/tasks/$LATER")"
[ "$STATUS" = "404" ] ||
  die "Eine Aufgabe von nach der Sicherung ist noch da (Status $STATUS): Die Daten wurden nicht ersetzt."
# A new upload shows that the volume belongs to the user of the API again.
call POST "/tasks/$TASK/attachments?name=Danach.txt" --header "content-type: text/plain" \
  --data-binary "nach der Wiederherstellung" >/dev/null ||
  die "Nach der Wiederherstellung lässt sich kein Anhang hochladen."

echo "7. Dasselbe Archiv auf einer Installation mit eigenem Passwort und eigenem APP_SECRET ..."
# A second server: its data volume was created with another database password. The archive
# must be refused without --env, and with --env the API must still reach the database.
docker compose down --volumes >/dev/null 2>&1
cp .env.example .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|; s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -hex 32)|" .env
# Keeps the port of the installation under test.
sed -i "s|^HAKERL_PORT=.*|HAKERL_PORT=${PORT:-8080}|" .env
chmod 600 .env
docker compose up -d --wait --wait-timeout 300 >/dev/null 2>&1 || die "Die zweite Installation startet nicht."
if ./scripts/restore.sh "$ARCHIVE" --yes >"$WORK/refused.log" 2>&1; then
  die "Ein Archiv mit anderem APP_SECRET wurde ohne --env angenommen."
fi
grep -q "anderes APP_SECRET" "$WORK/refused.log" ||
  die "Die Ablehnung nennt den Grund nicht: $(tail -n 2 "$WORK/refused.log")"
./scripts/restore.sh "$ARCHIVE" --yes --env | sed 's/^/   /'
ls .env.vor-wiederherstellung-* >/dev/null 2>&1 || die "Die bisherige .env wurde nicht aufgehoben."

echo "8. Prüfen ..."
rm -f "$JAR"
json POST /auth/login "$(jq -n --arg e "$EMAIL" --arg p "$PASSWORD" '{email:$e,password:$p}')" >/dev/null ||
  die "Die Anmeldung nach der Wiederherstellung mit --env scheitert."
[ "$(call GET "/attachments/$ATTACHMENT/file" | sha256sum)" = "$SUM" ] ||
  die "Der Anhang hat nach der Wiederherstellung mit --env einen anderen Inhalt."

echo "Sicherung und Wiederherstellung geprüft: Anmeldung, Aufgabe und Anhang sind zurück,"
echo "auch auf einer Installation mit eigenem Passwort."
