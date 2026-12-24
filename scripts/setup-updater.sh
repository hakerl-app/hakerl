#!/usr/bin/env bash
# Sets up the update service of Hakerl once (I10, docs/UPDATE.md): folders and systemd units.
#
#   ./scripts/setup-updater.sh            sets it up, or sets it up again
#   ./scripts/setup-updater.sh --remove   takes it away; updates by hand still work
#   ./scripts/setup-updater.sh --refresh  after an update: takes over changed units
set -euo pipefail
umask 022

UNITS="hakerl-update.service hakerl-update.path hakerl-update.timer"
SYSTEMD="${HAKERL_SYSTEMD_DIR:-/etc/systemd/system}"
# The user "node" in the image of the API.
APP_UID=1000

die() {
  echo "Fehler: $*" >&2
  exit 1
}

# The units, with the folder Hakerl really lies in. Returns 0 when anything changed.
install_units() {
  local unit changed=1
  for unit in $UNITS; do
    if ! sed "s#/opt/hakerl#$DIR#g" "deploy/systemd/$unit" | cmp -s - "$SYSTEMD/$unit"; then
      sed "s#/opt/hakerl#$DIR#g" "deploy/systemd/$unit" >"$SYSTEMD/$unit"
      changed=0
    fi
  done
  return $changed
}

main() {
  local unit tool
  cd "$(dirname "$0")/.."
  DIR="$(pwd)"
  case "${1:-}" in
    --refresh)
      [ -f "$SYSTEMD/hakerl-update.path" ] || exit 0
      if install_units; then systemctl daemon-reload; fi
      exit 0
      ;;
    "" | --remove) ;;
    *) die "Unbekannte Option: $1. Aufruf: ./scripts/setup-updater.sh [--remove]" ;;
  esac
  [ "$(id -u)" = 0 ] || die "Bitte als root ausführen."
  command -v systemctl >/dev/null || die "systemd fehlt auf diesem Server."

  if [ "${1:-}" = "--remove" ]; then
    systemctl disable --now hakerl-update.path hakerl-update.timer 2>/dev/null || true
    for unit in $UNITS; do
      rm -f "${SYSTEMD:?}/${unit:?}"
    done
    systemctl daemon-reload
    # The folders stay: the container has them mounted. Without a status the app offers nothing.
    rm -f update/status/status update/status/changelog.md
    echo "Der Update-Dienst ist entfernt. Updates gehen weiter von Hand: docs/UPDATE.md"
    exit 0
  fi

  [ -f .env ] || die "Die Datei .env fehlt. Zuerst Hakerl installieren: docs/INSTALL.md"
  for tool in git docker flock timeout; do
    command -v "$tool" >/dev/null || die "Das Programm $tool fehlt."
  done
  git rev-parse --verify --quiet HEAD >/dev/null ||
    die "Dieser Ordner ist kein Klon des Repos. Ohne Git gibt es keine Updates."

  # The app may write to the first folder only, and only root may write to the second.
  mkdir -p update/requests update/status
  chown root:root update update/status && chmod 755 update update/status
  chown "$APP_UID:$APP_UID" update/requests && chmod 700 update/requests

  install_units || true
  systemctl daemon-reload
  systemctl enable --now hakerl-update.path hakerl-update.timer
  systemctl start hakerl-update.service ||
    die "Die erste Prüfung ist fehlgeschlagen: journalctl -u hakerl-update -n 30"
  if ! docker compose exec -T api test -w /data/update/requests 2>/dev/null; then
    echo "Hakerl läuft noch ohne die neuen Ordner. Einmal neu starten: docker compose up -d --wait"
  fi
  echo "Der Update-Dienst ist eingerichtet. In Hakerl: Einstellungen → System."
}

main "$@"
exit
