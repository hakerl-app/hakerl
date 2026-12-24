# Externer Server mit WireGuard (I9)

Diese Anleitung ist für Hakerl auf einem gemieteten Server. Hakerl ist dort ausschließlich durch einen WireGuard-Tunnel erreichbar. Aus dem Internet antwortet der Server nur auf den Port des Tunnels und auf SSH.

Zielsystem ist Debian 12 oder neuer. Alle Befehle laufen als `root`. Hakerl ist nach `docs/INSTALL.md` installiert und liegt in `/opt/hakerl`.

Die Beispiele verwenden diese Werte. Ersetze sie überall durch deine:

| Wert | Bedeutung |
| --- | --- |
| `203.0.113.10` | Öffentliche Adresse des Servers |
| `51820` (UDP) | Port des Tunnels |
| `10.8.0.0/24` | Netz im Tunnel |
| `10.8.0.1` | Adresse des Servers im Tunnel. Unter ihr ist Hakerl erreichbar. |
| `10.8.0.2` | Adresse der Gegenstelle am Standort (Variante A) |
| `10.8.0.10` und weiter | Adressen einzelner Geräte (Variante B) |
| `192.168.10.0/24` | Netz der Firma (Variante A) |

Es gibt zwei Wege in den Tunnel. Beide lassen sich mischen:

| Variante | Passt, wenn |
| --- | --- |
| A: Standort-Tunnel | Alle Geräte im Firmennetz sollen Hakerl ohne eigene Einrichtung erreichen. Die Gegenstelle ist der Router der Firma oder eine kleine Linux-VM im Firmennetz. |
| B: Einzelgeräte | PC und Handy bekommen je eine eigene WireGuard-App. Für unterwegs und für das Homeoffice. |

## 1. Voraussetzungen

1. Hakerl läuft auf dem Server: `docs/INSTALL.md`, Abschnitte 1 bis 4, mit Schritt 6 in Abschnitt 3 (Server mit öffentlicher Adresse). Hakerl ist damit zunächst nur am Server selbst erreichbar. Die erste Anmeldung folgt durch den Tunnel, am Ende von Abschnitt 3 oder 4 dieser Anleitung.

2. Hat der Anbieter des Servers eine eigene Firewall, dort eingehend UDP 51820 und TCP 22 erlauben. Alles andere bleibt zu.

3. Die Sicherung ist eingerichtet, mit Kopie auf ein zweites System: `docs/SICHERUNG.md`.

## 2. Server einrichten

1. WireGuard installieren:

   ```bash
   apt-get update && apt-get install -y wireguard qrencode
   ```

2. Den Schlüssel des Servers erzeugen und den Tunnel `wg0` anlegen:

   ```bash
   (umask 077 && printf '[Interface]\nAddress = 10.8.0.1/24\nListenPort = 51820\nPrivateKey = %s\n' "$(wg genkey)" > /etc/wireguard/wg0.conf)
   ```

3. Die öffentliche Adresse des Servers mit Port ablegen. Sie kommt in die Konfiguration jeder Gegenstelle. Statt der Adresse geht auch ein Name:

   ```bash
   echo "203.0.113.10:51820" > /etc/wireguard/hakerl-endpoint
   ```

4. Den Tunnel starten, auch nach jedem Neustart:

   ```bash
   systemctl enable --now wg-quick@wg0 && wg show
   ```

   Die Ausgabe zeigt `interface: wg0` und `listening port: 51820`.

5. Docker erst nach dem Tunnel starten lassen. Sonst fehlt nach einem Neustart die Adresse, an die Hakerl gebunden ist:

   ```bash
   mkdir -p /etc/systemd/system/docker.service.d && cp /opt/hakerl/deploy/systemd/nach-wireguard.conf /etc/systemd/system/docker.service.d/ && systemctl daemon-reload
   ```

6. Hakerl nur an die Adresse im Tunnel binden:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=10.8.0.1|" .env && docker compose up -d --wait
   ```

7. Die Firewall: nur SSH und der Port des Tunnels:

   ```bash
   apt-get install -y ufw && ufw default deny incoming && ufw default allow outgoing && ufw allow 22/tcp && ufw allow 51820/udp && ufw --force enable
   ```

8. Den Port von Hakerl nur für Verbindungen aus dem Tunnel gelten lassen. Docker umgeht `ufw` bei den eigenen Ports; die Regel gehört deshalb in die Kette `DOCKER-USER`. Ein kleiner Dienst setzt sie bei jedem Start. Bei einem anderen `HAKERL_PORT` die Zahl in der ersten Zeile anpassen:

   ```bash
   PORT=8080
   sed "s/--ctorigdstport 8080/--ctorigdstport $PORT/" /opt/hakerl/deploy/systemd/hakerl-nur-wireguard.service > /etc/systemd/system/hakerl-nur-wireguard.service && systemctl daemon-reload && systemctl enable --now hakerl-nur-wireguard.service
   ```

Der Server ist fertig. Noch kommt niemand in den Tunnel; das folgt in Abschnitt 3 oder 4. Sobald das erste Gerät im Tunnel ist, folgt die erste Anmeldung unter `http://10.8.0.1:8080`: `docs/INSTALL.md`, Abschnitte 5 und 6.

## 3. Variante A: Standort-Tunnel

Die Gegenstelle am Standort baut den Tunnel auf. Die Geräte im Firmennetz erreichen Hakerl dann unter `http://10.8.0.1:8080`, ohne eigene Einrichtung.

1. Am Server den Standort als Teilnehmer anlegen, mit dem Netz der Firma:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh add standort 10.8.0.2 --site 192.168.10.0/24
   ```

2. Die Konfiguration für die Gegenstelle anzeigen:

   ```bash
   cat /etc/wireguard/clients/standort.conf
   ```

   Sie enthält den privaten Schlüssel der Gegenstelle. Behandle sie wie ein Passwort.

Weiter mit Schritt 3a oder 3b.

### 3a. Die Gegenstelle ist ein Router mit WireGuard

Das gilt für FRITZ!Box, MikroTik, OPNsense, pfSense, UniFi und ähnliche Geräte.

1. Im Router eine WireGuard-Verbindung anlegen. Viele Router lesen die Datei aus Schritt 2 direkt ein („Konfiguration importieren“). Sonst diese Werte aus der Datei übertragen:

   | Feld im Router | Zeile in der Datei |
   | --- | --- |
   | Privater Schlüssel | `PrivateKey` |
   | Adresse des Tunnels | `Address` (`10.8.0.2/32`) |
   | Öffentlicher Schlüssel der Gegenstelle | `PublicKey` |
   | Vorab geteilter Schlüssel (Pre-shared Key) | `PresharedKey` |
   | Endpunkt | `Endpoint` (`203.0.113.10:51820`) |
   | Erlaubte Netze | `AllowedIPs` (`10.8.0.0/24`) |
   | Keepalive | `PersistentKeepalive` (25 Sekunden) |

2. Der Router ist das Standard-Gateway der Geräte im Firmennetz. Eine eigene Route ist deshalb nicht nötig. Der Router darf die Verbindungen in den Tunnel nicht mit NAT umschreiben; dann sieht Hakerl die echten Adressen der Geräte.

### 3b. Die Gegenstelle ist eine Linux-VM im Firmennetz

Eine kleine VM mit Debian im Firmennetz, hier mit der Adresse `192.168.10.5`. Die Befehle laufen auf dieser VM, als `root`.

1. WireGuard installieren:

   ```bash
   apt-get update && apt-get install -y wireguard
   ```

2. Die Konfiguration vom Server holen:

   ```bash
   scp root@203.0.113.10:/etc/wireguard/clients/standort.conf /etc/wireguard/wg0.conf && chmod 600 /etc/wireguard/wg0.conf
   ```

3. Das Weiterleiten zwischen Firmennetz und Tunnel einschalten:

   ```bash
   echo "net.ipv4.ip_forward=1" > /etc/sysctl.d/99-hakerl-wireguard.conf && sysctl --system
   ```

4. Den Tunnel starten, auch nach jedem Neustart:

   ```bash
   systemctl enable --now wg-quick@wg0 && wg show
   ```

   Nach wenigen Sekunden steht dort eine Zeile `latest handshake`.

5. Am Router der Firma eine statische Route eintragen: Zielnetz `10.8.0.0/24` (Maske `255.255.255.0`), Gateway `192.168.10.5`. So finden alle Geräte im Firmennetz den Weg in den Tunnel.

### Prüfen von einem Gerät im Firmennetz

```bash
curl -fsS http://10.8.0.1:8080/api/health
```

Die Antwort ist `{"status":"ok","checks":{"database":"ok"}}`. Im Browser öffnet `http://10.8.0.1:8080` die Anmeldung.

## 4. Variante B: Einzelgeräte

Jedes Gerät bekommt einen eigenen Teilnehmer mit eigener Adresse und eigenem Schlüssel. Zwei Geräte teilen sich nie eine Konfiguration. Auf dem Gerät läuft die App „WireGuard“ (Windows, macOS, Linux, Android, iOS).

1. Ein Handy anlegen. Der Befehl zeigt einen QR-Code:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh add handy-anna 10.8.0.10 --qr
   ```

   In der App am Handy: „Tunnel hinzufügen“ → „Aus QR-Code erstellen“, den Code scannen, den Tunnel einschalten.

2. Einen PC oder Laptop anlegen und die Konfiguration anzeigen:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh add laptop-max 10.8.0.11 && cat /etc/wireguard/clients/laptop-max.conf
   ```

   Den Text als Datei `hakerl.conf` auf den PC bringen, auf sicherem Weg, zum Beispiel mit `scp`. In der App: „Tunnel aus Datei importieren“, dann einschalten.

3. Wenn das Gerät eingerichtet ist, die Konfiguration am Server löschen. Sie enthält den privaten Schlüssel des Geräts:

   ```bash
   rm /etc/wireguard/clients/laptop-max.conf
   ```

4. Alle Teilnehmer anzeigen:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh list
   ```

5. Ein Gerät ist verloren oder eine Person geht: den Teilnehmer entfernen. Das gilt sofort:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh remove handy-anna
   ```

Mit eingeschaltetem Tunnel öffnet das Gerät Hakerl unter `http://10.8.0.1:8080`. Durch den Tunnel geht nur der Verkehr zu Hakerl; alles andere nimmt den gewohnten Weg.

## 5. Name und HTTPS im Tunnel

Der Tunnel verschlüsselt schon. Hakerl funktioniert deshalb auch unter `http://10.8.0.1:8080`. Ein Name mit HTTPS lohnt sich trotzdem: Die Adresse ist leichter zu merken, und der Browser erlaubt nur über HTTPS, Hakerl am Handy als App zu installieren und Push-Nachrichten zu empfangen (`docs/INSTALL.md`, Abschnitt 7). Für Push muss der Server außerdem die Push-Dienste im Internet erreichen; die Nachrichten kommen über diese Dienste auf die Geräte, auch ohne Tunnel.

1. Einen DNS-Eintrag vom Typ A anlegen: `hakerl.firma.example` zeigt auf `10.8.0.1`. Das geht im internen DNS der Firma oder im öffentlichen DNS der Domain; die Adresse ist ohnehin nur im Tunnel erreichbar.

2. Caddy installieren und nach dem Tunnel starten lassen:

   ```bash
   apt-get update && apt-get install -y caddy && mkdir -p /etc/systemd/system/caddy.service.d && cp /opt/hakerl/deploy/systemd/nach-wireguard.conf /etc/systemd/system/caddy.service.d/ && systemctl daemon-reload
   ```

3. Hakerl hinter Caddy stellen. Hakerl hört dann nur noch am Server selbst, Caddy hört an der Adresse im Tunnel:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=127.0.0.1|; s|^HAKERL_PORT=.*|HAKERL_PORT=8080|; s|^TRUST_PROXY_HOPS=.*|TRUST_PROXY_HOPS=2|" .env && docker compose up -d --wait
   ```

4. Caddy einrichten. Den Namen in der ersten Zeile anpassen, bei einem anderen Tunnel-Netz auch die Adresse des Servers im Tunnel in der zweiten:

   ```bash
   NAME=hakerl.firma.example
   ADRESSE=10.8.0.1
   sed "s/hakerl.firma.example/$NAME/; s/bind 10.8.0.1/bind $ADRESSE/" /opt/hakerl/deploy/caddy/Caddyfile.wireguard > /etc/caddy/Caddyfile && systemctl restart caddy
   ```

5. Die Firewall für HTTPS öffnen, aber nur im Tunnel:

   ```bash
   ufw allow in on wg0 to any port 80,443 proto tcp
   ```

Für das Zertifikat gibt es zwei Wege.

### 5a. Eigene Zertifizierungsstelle

Das ist der Weg der Vorlage: Caddy stellt das Zertifikat selbst aus. Jedes Gerät muss dafür einmal das Stammzertifikat von Caddy als vertrauenswürdig eintragen.

1. Das Stammzertifikat anzeigen:

   ```bash
   cat /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
   ```

2. Den Text als Datei `hakerl-ca.crt` auf jedes Gerät bringen und dort als vertrauenswürdige Stammzertifizierungsstelle eintragen:

   | System | Weg |
   | --- | --- |
   | Windows | Datei öffnen → „Zertifikat installieren“ → „Lokaler Computer“ → Speicher „Vertrauenswürdige Stammzertifizierungsstellen“ |
   | macOS | Datei öffnen → Schlüsselbund „System“ → Zertifikat öffnen → „Vertrauen“ → „Immer vertrauen“ |
   | Android | Einstellungen → Sicherheit → Verschlüsselung und Anmeldedaten → Zertifikat installieren → CA-Zertifikat |
   | iOS | Datei öffnen → Profil installieren; dann Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen → einschalten |
   | Linux (Debian) | `cp hakerl-ca.crt /usr/local/share/ca-certificates/ && update-ca-certificates`; Firefox führt eine eigene Liste |

   Das Stammzertifikat gilt zehn Jahre. Das Zertifikat für den Namen erneuert Caddy von selbst.

### 5b. Öffentliches Zertifikat über die DNS-Challenge

Die Geräte brauchen dann nichts einzutragen. Dafür braucht der Server Zugriff auf das DNS der Domain: Er beweist Let’s Encrypt über einen DNS-Eintrag, dass ihm der Name gehört. Das Beispiel ist für eine Domain bei Cloudflare; für andere Anbieter gibt es entsprechende Pakete `python3-certbot-dns-…`.

1. `certbot` mit der Erweiterung für den DNS-Anbieter installieren:

   ```bash
   apt-get update && apt-get install -y certbot python3-certbot-dns-cloudflare
   ```

2. Den API-Token des DNS-Anbieters ablegen. Der Token braucht nur das Recht, DNS-Einträge der Domain zu ändern. Den Token in der ersten Zeile einsetzen:

   ```bash
   TOKEN=hier-den-token-einsetzen
   (umask 077 && echo "dns_cloudflare_api_token = $TOKEN" > /root/cloudflare.ini)
   ```

3. Das Zertifikat holen. Name und E-Mail-Adresse in den ersten zwei Zeilen anpassen. Nach jeder Erneuerung kopiert `certbot` das Zertifikat für Caddy und lädt Caddy neu:

   ```bash
   NAME=hakerl.firma.example
   MAIL=admin@firma.example
   certbot certonly --dns-cloudflare --dns-cloudflare-credentials /root/cloudflare.ini -d "$NAME" --non-interactive --agree-tos -m "$MAIL" --deploy-hook "install -o caddy -g caddy -m 600 /etc/letsencrypt/live/$NAME/fullchain.pem /etc/caddy/hakerl.crt && install -o caddy -g caddy -m 600 /etc/letsencrypt/live/$NAME/privkey.pem /etc/caddy/hakerl.key && systemctl reload caddy"
   ```

4. Caddy auf dieses Zertifikat umstellen:

   ```bash
   sed -i "s|tls internal|tls /etc/caddy/hakerl.crt /etc/caddy/hakerl.key|" /etc/caddy/Caddyfile && systemctl reload caddy
   ```

### Prüfen von einem Gerät im Tunnel

```bash
curl -fsS https://hakerl.firma.example/api/health
```

## 6. Hinweis: Variante C, Hakerl bleibt intern

Es geht auch umgekehrt: Hakerl läuft auf einem Server in der Firma, und der gemietete Server ist nur der öffentliche Eingang. Er nimmt HTTPS an und leitet durch den Tunnel zu Hakerl weiter. Hakerl ist dann aus dem Internet erreichbar. Deshalb gilt zusätzlich alles aus `docs/BETRIEB-INTERNET.md`: Zwei-Faktor-Anmeldung für alle, `PUBLIC_MODE=true`, Härtung.

1. Am gemieteten Server: das Repo holen (`docs/INSTALL.md`, Abschnitt 2 und Abschnitt 3, Schritte 1 bis 3; Hakerl wird dort nicht gestartet), dann Abschnitt 2 dieser Anleitung, Schritte 1 bis 4.

2. Am gemieteten Server den internen Server als Teilnehmer anlegen:

   ```bash
   cd /opt/hakerl && ./scripts/wireguard-peer.sh add hakerl-intern 10.8.0.2
   ```

3. Am internen Server: WireGuard installieren, die Konfiguration holen, den Tunnel starten und Docker nach dem Tunnel starten lassen:

   ```bash
   apt-get update && apt-get install -y wireguard && scp root@203.0.113.10:/etc/wireguard/clients/hakerl-intern.conf /etc/wireguard/wg0.conf && chmod 600 /etc/wireguard/wg0.conf && systemctl enable --now wg-quick@wg0 && mkdir -p /etc/systemd/system/docker.service.d && cp /opt/hakerl/deploy/systemd/nach-wireguard.conf /etc/systemd/system/docker.service.d/ && systemctl daemon-reload
   ```

4. Am internen Server Hakerl an die Adresse im Tunnel binden und den Proxy davor eintragen:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=10.8.0.2|; s|^HAKERL_PORT=.*|HAKERL_PORT=8080|; s|^TRUST_PROXY_HOPS=.*|TRUST_PROXY_HOPS=2|" .env && docker compose up -d --wait
   ```

5. Am gemieteten Server Caddy einrichten wie in `docs/BETRIEB-INTERNET.md`, Variante A, Schritte 1 bis 3. Das Ziel ist hier der interne Server im Tunnel. Den Namen in der ersten Zeile anpassen:

   ```bash
   NAME=hakerl.firma.example
   sed "s/hakerl.firma.example/$NAME/; s/127.0.0.1:8080/10.8.0.2:8080/" /opt/hakerl/deploy/caddy/Caddyfile > /etc/caddy/Caddyfile && systemctl reload caddy
   ```

6. Am gemieteten Server die Firewall: SSH, HTTP, HTTPS und der Port des Tunnels:

   ```bash
   apt-get install -y ufw && ufw default deny incoming && ufw default allow outgoing && ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 51820/udp && ufw --force enable
   ```

7. Weiter mit `docs/BETRIEB-INTERNET.md`, Abschnitt 5 (öffentlicher Modus) und Abschnitt 6 (Härtung).

## 7. Kalender-Abo im Tunnel

Unter „Einstellungen“ → „Arbeitsweise“ → „Kalender-Abo“ erzeugt jeder Benutzer eine geheime Adresse für seinen Kalender. Welches Outlook sie erreicht, hängt davon ab, wo es das Abo abholt:

- **Klassisches Outlook** auf einem Rechner im Tunnel oder im Firmennetz holt das Abo selbst und erreicht Hakerl. Das geht in den Varianten A und B.
- **Outlook im Web und das neue Outlook** holen ein Abo aus der Cloud von Microsoft. Die erreicht Hakerl im Tunnel nicht. Für diese beiden geht das Abo nur in Variante C, in der Hakerl aus dem Internet erreichbar ist.

Für den Betrieb nur im Tunnel wird kein Pfad eigens nach außen geöffnet: Das würde Hakerl für die ganze Welt erreichbar machen, sobald jemand die Adresse kennt. Die Adresse enthält ihr Geheimnis; der nginx im Web-Container schreibt für `/api/calendar/` kein Zugriffsprotokoll.

## 8. Schnell erfassen vom Handy

Am Android-Handy legt „Teilen“ → „Hakerl“ eine Aufgabe in „Meine Aufgaben“, am iPhone ein Kurzbefehl mit einem Zugriffstoken. Beides geht nur, solange der Tunnel am Handy aktiv ist; die App am Android-Handy braucht dazu den Namen mit HTTPS aus Abschnitt 5. Ein Kurzbefehl ohne Tunnel bekommt keine Antwort. Die Schritte für die Benutzer stehen in `docs/HANDY.md`.

## Prüfen

- Der Tunnel steht. Am Server:

  ```bash
  wg show
  ```

  Bei jedem aktiven Teilnehmer steht `latest handshake` mit einer Zeit von höchstens zwei Minuten.

- Hakerl antwortet im Tunnel. Von einem Gerät im Tunnel:

  ```bash
  curl -fsS http://10.8.0.1:8080/api/health
  ```

- Hakerl hört nur an der Adresse im Tunnel. Am Server; in der Ausgabe steht `10.8.0.1:8080` und nicht `0.0.0.0:8080`:

  ```bash
  ss -ltn | grep 8080
  ```

- Hakerl antwortet nicht aus dem Internet. Von einem Rechner außerhalb, ohne Tunnel; der Befehl endet nach fünf Sekunden mit einem Fehler:

  ```bash
  curl -m 5 http://203.0.113.10:8080/api/health
  ```

- Portscan von außen. Von einem Rechner außerhalb, ohne Tunnel:

  ```bash
  apt-get install -y nmap && nmap -Pn -p- 203.0.113.10
  ```

  Offen ist nur `22/tcp`. Der Port des Tunnels ist UDP und antwortet einem Scan nicht.

- Nach einem Neustart des Servers (`reboot`) laufen Tunnel und Hakerl wieder:

  ```bash
  systemctl is-active wg-quick@wg0 docker && cd /opt/hakerl && docker compose ps --format "{{.Service}}: {{.Status}}"
  ```

## Fehlersuche

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| Bei `wg show` fehlt `latest handshake` | Die Pakete kommen nicht an. UDP 51820 muss in der Firewall des Anbieters offen sein; in `/etc/wireguard/hakerl-endpoint` muss die öffentliche Adresse stehen. Manche Gäste- und Firmennetze sperren UDP: mit dem Handy im Mobilfunk gegenprüfen. |
| Der Handshake steht, aber Hakerl antwortet nicht | `HAKERL_BIND` in `/opt/hakerl/.env` ist nicht `10.8.0.1`, oder Hakerl läuft nicht: `cd /opt/hakerl && docker compose ps`. |
| Nach einem Neustart läuft `web` nicht, in `docker compose logs web` steht `cannot assign requested address` | Docker ist vor dem Tunnel gestartet. Abschnitt 2, Schritt 5 wiederholen, dann `cd /opt/hakerl && docker compose up -d --wait`. |
| Geräte im Firmennetz erreichen `10.8.0.1` nicht, die Gegenstelle selbst aber schon | Die Route fehlt (Abschnitt 3b, Schritt 5), das Weiterleiten ist aus (Schritt 3), oder der Standort wurde ohne `--site` angelegt. Dann: `./scripts/wireguard-peer.sh remove standort` und neu anlegen. |
| Seiten laden sehr langsam oder bleiben hängen | Die Pakete sind für den Weg zu groß. In der Konfiguration der Gegenstelle unter `[Interface]` die Zeile `MTU = 1380` ergänzen und den Tunnel neu starten. |
| `Die Adresse … ist schon vergeben` | Jeder Teilnehmer braucht eine eigene Adresse. `./scripts/wireguard-peer.sh list` zeigt die vergebenen. |
| Der Browser warnt vor dem Zertifikat (Abschnitt 5a) | Das Stammzertifikat fehlt auf diesem Gerät. Abschnitt 5a, Schritt 2. |
| `certbot` scheitert (Abschnitt 5b) | Der Token darf die DNS-Einträge der Domain nicht ändern, oder der Server erreicht den Anbieter nicht. `certbot` nennt den Grund in der Ausgabe. |
| Der Tunnel soll weg | `systemctl disable --now wg-quick@wg0 hakerl-nur-wireguard.service`, `rm /etc/systemd/system/docker.service.d/nach-wireguard.conf`, `HAKERL_BIND` in `.env` zurückstellen, dann `systemctl daemon-reload && cd /opt/hakerl && docker compose up -d --wait`. |
