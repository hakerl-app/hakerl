#!/usr/bin/env bash
# Hakerl behind WireGuard (I9, docs/BETRIEB-WIREGUARD.md): adds, removes and lists the peers
# of the tunnel on the server.
#
#   ./scripts/wireguard-peer.sh add <name> <tunnel address> [--site <network>] [--qr]
#   ./scripts/wireguard-peer.sh remove <name>
#   ./scripts/wireguard-peer.sh list
#
# "add" creates the keys of the peer, enters it into /etc/wireguard/wg0.conf, applies that to
# the running tunnel and writes the configuration for the other side to
# /etc/wireguard/clients/<name>.conf. That file holds the private key of the peer.
set -euo pipefail
umask 077

WG_DIR="${WG_DIR:-/etc/wireguard}"
IFACE="${WG_IFACE:-wg0}"
CONF="$WG_DIR/$IFACE.conf"
CLIENTS="$WG_DIR/clients"
ENDPOINT_FILE="$WG_DIR/hakerl-endpoint"
MARK="# hakerl-peer:"

die() {
  echo "Fehler: $*" >&2
  exit 1
}

usage() {
  cat <<'TEXT'
Aufruf:
  ./scripts/wireguard-peer.sh add <Name> <Tunnel-Adresse> [--site <Netz>] [--qr]
  ./scripts/wireguard-peer.sh remove <Name>
  ./scripts/wireguard-peer.sh list

  <Name>            Kurzer Name des Geräts: Kleinbuchstaben, Ziffern, Bindestrich.
  <Tunnel-Adresse>  Freie Adresse im Tunnel-Netz, zum Beispiel 10.8.0.10.
  --site <Netz>     Für einen Standort: das Netz dahinter, zum Beispiel 192.168.10.0/24.
  --qr              Zeigt die Konfiguration als QR-Code für die WireGuard-App am Handy.
TEXT
}

# Four numbers from 0 to 255 without leading zeros: the shell would read 010 as octal.
is_ipv4() {
  local part
  [[ "$1" =~ ^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$ ]] || return 1
  for part in ${1//./ }; do
    [ "$part" -le 255 ] || return 1
  done
}

ip_to_int() {
  local a b c d
  IFS=. read -r a b c d <<<"$1"
  echo $(((10#$a << 24) + (10#$b << 16) + (10#$c << 8) + 10#$d))
}

# in_net <address> <network/prefix>
in_net() {
  local prefix="${2#*/}" mask
  mask=$((prefix == 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) & 0xFFFFFFFF))
  [ $(($(ip_to_int "$1") & mask)) -eq $(($(ip_to_int "${2%/*}") & mask)) ]
}

# The network of an address with prefix: 10.8.0.1/24 becomes 10.8.0.0/24.
network_of() {
  local prefix="${1#*/}" mask net
  mask=$((prefix == 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) & 0xFFFFFFFF))
  net=$(($(ip_to_int "${1%/*}") & mask))
  echo "$(((net >> 24) & 255)).$(((net >> 16) & 255)).$(((net >> 8) & 255)).$((net & 255))/$prefix"
}

need_setup() {
  command -v wg >/dev/null || die "Das Programm wg fehlt: apt-get install -y wireguard"
  [ -f "$CONF" ] || die "$CONF fehlt. Zuerst den Server einrichten (docs/BETRIEB-WIREGUARD.md, Abschnitt 2)."
}

# Applies the file to the running tunnel without interrupting the other peers.
apply() {
  if wg show "$IFACE" >/dev/null 2>&1; then
    wg syncconf "$IFACE" <(wg-quick strip "$IFACE")
  else
    echo "Hinweis: Der Tunnel $IFACE läuft nicht. Die Änderung gilt ab: systemctl start wg-quick@$IFACE"
  fi
}

names() {
  sed -n "s/^$MARK //p" "$CONF"
}

# A peer of this script is its mark, the line [Peer] and the settings below it. Whatever
# follows (an empty line, a comment, a section somebody added by hand) is not part of it.

# The AllowedIPs line of one peer.
allowed_of() {
  awk -v mark="$MARK $1" '
    $0 == mark { inside = 1; header = 0; next }
    inside && !header && /^\[Peer\]$/ { header = 1; next }
    inside && header && /^AllowedIPs *= */ { sub(/^AllowedIPs *= */, ""); print; next }
    inside && header && /^(PublicKey|PresharedKey|Endpoint|PersistentKeepalive) *=/ { next }
    { inside = 0 }
  ' "$CONF"
}

# Takes one peer out of the file; runs of empty lines shrink to one.
drop_block() {
  local tmp
  tmp="$(mktemp "$CONF.XXXXXX")"
  awk -v mark="$MARK $1" '
    $0 == mark { skip = 1; header = 0; next }
    skip && !header && /^\[Peer\]$/ { header = 1; next }
    skip && header && /^(PublicKey|PresharedKey|AllowedIPs|Endpoint|PersistentKeepalive) *=/ { next }
    { skip = 0; print }
  ' "$CONF" | cat -s >"$tmp"
  mv "$tmp" "$CONF"
}

add() {
  local name="" address="" site="" qr="no"
  while [ $# -gt 0 ]; do
    case "$1" in
      --site)
        [ $# -ge 2 ] || die "--site braucht ein Netz, zum Beispiel 192.168.10.0/24."
        site="$2"
        shift 2
        ;;
      --qr)
        qr="yes"
        shift
        ;;
      -*) die "Unbekannte Option: $1" ;;
      *)
        if [ -z "$name" ]; then
          name="$1"
        elif [ -z "$address" ]; then
          address="$1"
        else
          die "Zu viele Angaben: $1"
        fi
        shift
        ;;
    esac
  done
  [ -n "$name" ] && [ -n "$address" ] || {
    usage >&2
    die "Name und Tunnel-Adresse fehlen."
  }
  [[ "$name" =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] ||
    die "Der Name darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten: $name"
  is_ipv4 "$address" || die "Das ist keine Adresse wie 10.8.0.10: $address"

  need_setup
  local server_address tunnel_net
  server_address="$(sed -n 's/^Address = //p' "$CONF" | head -n 1 | cut -d, -f1 | tr -d ' ')"
  [[ "$server_address" == */* ]] || die "In $CONF fehlt die Zeile Address mit Netzmaske, zum Beispiel 10.8.0.1/24."
  tunnel_net="$(network_of "$server_address")"
  in_net "$address" "$tunnel_net" || die "Die Adresse $address liegt nicht im Tunnel-Netz $tunnel_net."
  [ "$address" != "${server_address%/*}" ] || die "Die Adresse $address gehört dem Server."
  ! names | grep -qx "$name" || die "Den Namen gibt es schon: $name"
  ! grep -Eq "^AllowedIPs = (.*[ ,])?${address//./\\.}/32([ ,].*)?$" "$CONF" ||
    die "Die Adresse $address ist schon vergeben."
  if [ -n "$site" ]; then
    [[ "$site" == */* ]] && is_ipv4 "${site%/*}" && [[ "${site#*/}" =~ ^[0-9]+$ ]] && [ "${site#*/}" -le 32 ] ||
      die "Das ist kein Netz wie 192.168.10.0/24: $site"
    # The address of the network, not the one of a device in it: wg and ip refuse the latter.
    [ "$(network_of "$site")" = "$site" ] ||
      die "$site ist die Adresse eines Geräts, nicht die eines Netzes. Gemeint ist wohl: $(network_of "$site")"
    ! in_net "${site%/*}" "$tunnel_net" || die "Das Netz $site überschneidet sich mit dem Tunnel-Netz $tunnel_net."
  fi
  [ -s "$ENDPOINT_FILE" ] ||
    die "$ENDPOINT_FILE fehlt. Dort steht die öffentliche Adresse des Servers mit Port, zum Beispiel:
echo \"203.0.113.10:51820\" > $ENDPOINT_FILE"

  local endpoint server_public private public shared allowed file
  endpoint="$(head -n 1 "$ENDPOINT_FILE" | tr -d ' \r')"
  server_public="$(sed -n 's/^PrivateKey = //p' "$CONF" | head -n 1 | tr -d ' ' | wg pubkey)"
  private="$(wg genkey)"
  public="$(printf '%s\n' "$private" | wg pubkey)"
  shared="$(wg genpsk)"
  allowed="$address/32"
  [ -z "$site" ] || allowed="$allowed, $site"

  printf '\n%s %s\n[Peer]\nPublicKey = %s\nPresharedKey = %s\nAllowedIPs = %s\n' \
    "$MARK" "$name" "$public" "$shared" "$allowed" >>"$CONF"

  mkdir -p "$CLIENTS"
  file="$CLIENTS/$name.conf"
  {
    echo "# Hakerl, WireGuard: $name"
    echo "[Interface]"
    echo "PrivateKey = $private"
    echo "Address = $address/32"
    echo
    echo "[Peer]"
    echo "PublicKey = $server_public"
    echo "PresharedKey = $shared"
    echo "Endpoint = $endpoint"
    echo "AllowedIPs = $tunnel_net"
    echo "PersistentKeepalive = 25"
  } >"$file"

  # What the running tunnel refuses must not stay in the file: the next start of the tunnel
  # would fail on it, and with the tunnel Hakerl.
  if ! apply; then
    drop_block "$name"
    rm -f "$file"
    die "Der Tunnel nimmt den Teilnehmer nicht an. Es wurde nichts geändert."
  fi
  if [ -n "$site" ] && wg show "$IFACE" >/dev/null 2>&1; then
    # wg-quick sets routes only when the tunnel starts; a running tunnel gets this one now.
    if ! ip route replace "$site" dev "$IFACE"; then
      drop_block "$name"
      rm -f "$file"
      apply || true
      die "Die Route zum Netz $site lässt sich nicht setzen. Es wurde nichts geändert."
    fi
  fi

  echo "Teilnehmer angelegt: $name ($allowed)"
  echo "Konfiguration für die Gegenstelle: $file"
  if [ "$qr" = "yes" ]; then
    command -v qrencode >/dev/null || die "Das Programm qrencode fehlt: apt-get install -y qrencode"
    qrencode -t ansiutf8 <"$file"
  fi
}

remove() {
  local name="${1:-}" allowed entry
  [ -n "$name" ] || die "Der Name fehlt."
  need_setup
  names | grep -qx "$name" || die "Diesen Teilnehmer gibt es nicht: $name"
  allowed="$(allowed_of "$name")"

  drop_block "$name"
  rm -f "$CLIENTS/$name.conf"

  apply
  if wg show "$IFACE" >/dev/null 2>&1; then
    for entry in ${allowed//,/ }; do
      # The route to the network of a site goes with the site.
      [[ "$entry" == */32 ]] || ip route del "$entry" dev "$IFACE" 2>/dev/null || true
    done
  fi
  echo "Teilnehmer entfernt: $name"
}

list() {
  need_setup
  local name
  for name in $(names); do
    printf '%-24s %s\n' "$name" "$(allowed_of "$name")"
  done
}

case "${1:-}" in
  add)
    shift
    add "$@"
    ;;
  remove)
    shift
    remove "$@"
    ;;
  list) list ;;
  -h | --help | "")
    usage
    ;;
  *)
    usage >&2
    die "Unbekannter Befehl: $1"
    ;;
esac
