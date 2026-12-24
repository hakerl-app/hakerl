# Freigabe ins Internet (I8)

Diese Anleitung macht Hakerl aus dem Internet erreichbar, verschlüsselt über HTTPS. Zielsystem ist Debian 12 oder neuer. Alle Befehle laufen als `root`. Hakerl ist nach `docs/INSTALL.md` installiert und liegt in `/opt/hakerl`.

Im Internet gilt eine strengere Regel als im internen Netz: Die Zwei-Faktor-Anmeldung ist für alle Pflicht, und der öffentliche Modus (`PUBLIC_MODE=true`) ist an. Ohne beides gehört Hakerl nicht ins Internet.

Es gibt drei Wege. Wähle einen:

| Variante | Passt, wenn |
| --- | --- |
| A: Caddy am selben Server | Der Server hat eine öffentliche Adresse, oder der Router leitet die Ports 80 und 443 zu ihm weiter. Der einfachste Weg. |
| B: vorhandener Reverse-Proxy oder Firewall | Im Haus gibt es schon einen Reverse-Proxy mit eigenem Zertifikat (nginx, HAProxy, Sophos, FortiGate und ähnliche). |
| C: Cloudflare Tunnel | Es sollen keine Ports geöffnet werden. Die Domain liegt bei Cloudflare. |

In allen Beispielen heißt Hakerl `hakerl.firma.example`. Ersetze den Namen überall durch deinen.

## 1. Vorbereiten

1. Die Sicherung muss eingerichtet sein, mit Kopie auf ein zweites System: `docs/SICHERUNG.md`, Abschnitte 2 und 3.

2. Als Admin die eigene Zwei-Faktor-Anmeldung einrichten, solange Hakerl noch intern ist: „Einstellungen“ → „Sicherheit“ → „Zwei-Faktor-Anmeldung“. Die Wiederherstellungscodes sicher ablegen. So ist geprüft, dass die Uhr des Servers stimmt und die App funktioniert.

3. Allen Benutzern sagen: Bei der nächsten Anmeldung verlangt Hakerl eine Authenticator-App (zum Beispiel Aegis, 2FAS, Google Authenticator oder Microsoft Authenticator). Wer noch keinen zweiten Faktor hat, richtet ihn dann ein und kommt vorher nicht weiter.

4. Prüfen, dass `APP_SECRET` gesetzt ist. Der Befehl zeigt `1`:

   ```bash
   grep -c "^APP_SECRET=.\{32,\}" /opt/hakerl/.env
   ```

   Bei `0`: Der Befehl zum Nachtragen steht in `.env.example` beim Wert `APP_SECRET`.

Steht der Server von Anfang an im Internet (`docs/INSTALL.md`, Abschnitt 3, Schritt 6), gibt es noch keine Anmeldung. Dann gilt diese Reihenfolge: Abschnitt 2, 3 oder 4 dieser Anleitung, danach über `https://` die erste Anmeldung und Schritt 2 von oben (`docs/INSTALL.md`, Abschnitte 5 und 6), dann Abschnitt 5.

## 2. Variante A: Caddy am selben Server

Caddy nimmt die Verbindungen aus dem Internet an, holt und erneuert das Zertifikat von selbst und leitet an Hakerl weiter.

1. Im DNS einen Eintrag vom Typ A für `hakerl.firma.example` auf die öffentliche Adresse des Servers anlegen. Bei IPv6 zusätzlich einen Eintrag vom Typ AAAA. Prüfen:

   ```bash
   getent hosts hakerl.firma.example
   ```

   Die Ausgabe zeigt die öffentliche Adresse.

2. Die Ports 80 und 443 (TCP) müssen aus dem Internet am Server ankommen. Steht der Server hinter einem Router, dort beide Ports zum Server weiterleiten. Port 80 braucht Caddy für das Zertifikat und für die Umleitung auf HTTPS.

3. Caddy installieren:

   ```bash
   apt-get update && apt-get install -y caddy
   ```

4. Hakerl nur noch für den Server selbst erreichbar machen und ihm sagen, dass ein Proxy davor steht. Der Port von Hakerl steht danach auf 8080, auch wenn bei der Installation ein anderer gewählt wurde; nach außen gelten 80 und 443 von Caddy:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=127.0.0.1|; s|^HAKERL_PORT=.*|HAKERL_PORT=8080|; s|^TRUST_PROXY_HOPS=.*|TRUST_PROXY_HOPS=2|" .env && docker compose up -d --wait
   ```

5. Caddy einrichten. Den Namen in der ersten Zeile anpassen:

   ```bash
   NAME=hakerl.firma.example
   sed "s/hakerl.firma.example/$NAME/" /opt/hakerl/deploy/caddy/Caddyfile > /etc/caddy/Caddyfile && systemctl reload caddy
   ```

   Die Vorlage `deploy/caddy/Caddyfile` hat nur zwei Zeilen Inhalt. Mehr ist nicht nötig: Caddy reicht den Namen, die Adresse der Benutzer und das Protokoll von selbst weiter, ebenso WebSocket-Verbindungen. Eine Grenze für Uploads hat Caddy nicht; es gilt `ATTACHMENT_MAX_MB` aus `.env`.

6. Prüfen. Das Zertifikat kommt beim ersten Aufruf; das dauert bis zu einer Minute:

   ```bash
   curl -fsS https://hakerl.firma.example/api/health
   ```

   Die Antwort ist `{"status":"ok","checks":{"database":"ok"}}`.

7. Weiter mit Abschnitt 5.

## 3. Variante B: vorhandener Reverse-Proxy oder Firewall

Der vorhandene Proxy nimmt HTTPS an und leitet an Hakerl weiter. Er muss vier Dinge tun:

| Was | Warum |
| --- | --- |
| Den Namen unverändert weitergeben: Kopfzeile `Host` wie vom Browser gesendet, mit Port, falls einer dabei ist | Hakerl vergleicht ihn mit der Herkunft der Anfrage. Stimmt er nicht, lehnt Hakerl jede Änderung ab („Request from a foreign origin“). |
| `X-Forwarded-Proto: https` setzen | Daran erkennt Hakerl die verschlüsselte Verbindung. |
| `X-Forwarded-For` mit der Adresse des Benutzers setzen oder ergänzen | Die Begrenzung der Anmeldeversuche zählt je Adresse. Ohne diese Zeile teilen sich alle Benutzer eine Adresse. |
| WebSocket-Verbindungen unter `/api/` durchlassen (`Upgrade` und `Connection`), mit langer Wartezeit | Darüber laufen die Aktualisierungen in Echtzeit. |

Dazu muss der Proxy Uploads in der Größe von `ATTACHMENT_MAX_MB` zulassen (Vorgabe 25 MB).

1. Hakerl an die Adresse binden, über die der Proxy es erreicht, und die Zahl der Proxys eintragen. Läuft der Proxy am selben Server:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=127.0.0.1|; s|^HAKERL_PORT=.*|HAKERL_PORT=8080|; s|^TRUST_PROXY_HOPS=.*|TRUST_PROXY_HOPS=2|" .env && docker compose up -d --wait
   ```

   Der Port von Hakerl steht danach auf 8080; die Vorlage für nginx leitet dorthin weiter.

   Läuft der Proxy auf einem anderen Gerät, steht bei `HAKERL_BIND` die interne Adresse des Servers, zum Beispiel `192.168.10.20`. Dann darf nur der Proxy den Port 8080 erreichen; das regelt die Firewall im Abschnitt 6.

   `TRUST_PROXY_HOPS` ist die Zahl der Proxys vor Hakerl plus eins. Ein Proxy: 2. Zwei Proxys hintereinander, zum Beispiel Firewall und nginx: 3.

2. Den Proxy einrichten. Für nginx am selben Server liegt eine Vorlage im Repo: `deploy/nginx/hakerl.conf`. Den Namen und die beiden Dateien des Zertifikats in den ersten drei Zeilen anpassen:

   ```bash
   NAME=hakerl.firma.example
   ZERTIFIKAT=/etc/ssl/hakerl/fullchain.pem
   SCHLUESSEL=/etc/ssl/hakerl/privkey.pem
   sed "s|hakerl.firma.example|$NAME|; s|/etc/ssl/hakerl/fullchain.pem|$ZERTIFIKAT|; s|/etc/ssl/hakerl/privkey.pem|$SCHLUESSEL|" /opt/hakerl/deploy/nginx/hakerl.conf > /etc/nginx/conf.d/hakerl.conf && nginx -t && systemctl reload nginx
   ```

   Die Vorlage erlaubt Uploads bis 25 MB. Wer `ATTACHMENT_MAX_MB` erhöht hat, erhöht in `/etc/nginx/conf.d/hakerl.conf` auch `client_max_body_size`.

   Für andere Geräte gelten dieselben vier Punkte aus der Tabelle oben. Bei Firewalls heißen sie oft „Host-Header beibehalten“, „X-Forwarded-Header hinzufügen“ und „WebSocket zulassen“.

3. Prüfen:

   ```bash
   curl -fsS https://hakerl.firma.example/api/health
   ```

4. Weiter mit Abschnitt 5.

## 4. Variante C: Cloudflare Tunnel

Der Server baut selbst eine Verbindung zu Cloudflare auf. Am Router und an der Firewall wird kein Port geöffnet. Cloudflare nimmt HTTPS an und reicht die Anfragen durch den Tunnel weiter.

Das solltest du wissen: Cloudflare entschlüsselt den Verkehr und kann ihn mitlesen. Im kostenlosen Tarif sind Uploads auf 100 MB begrenzt; `ATTACHMENT_MAX_MB` darf dann nicht größer sein. Die Domain muss in einem Konto bei Cloudflare liegen.

1. `cloudflared` installieren:

   ```bash
   mkdir -p --mode=0755 /usr/share/keyrings && curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg && echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list && apt-get update && apt-get install -y cloudflared
   ```

2. Am Konto anmelden. Der Befehl zeigt eine Adresse; öffne sie im Browser, melde dich bei Cloudflare an und wähle die Domain:

   ```bash
   cloudflared tunnel login
   ```

3. Den Tunnel anlegen und den Namen im DNS von Cloudflare eintragen:

   ```bash
   cloudflared tunnel create hakerl && cloudflared tunnel route dns hakerl hakerl.firma.example
   ```

4. Den Tunnel einrichten. Den Namen in der ersten Zeile anpassen:

   ```bash
   NAME=hakerl.firma.example
   mkdir -p /etc/cloudflared && sed "s|hakerl.firma.example|$NAME|; s|CREDENTIALS_FILE|$(ls /root/.cloudflared/*.json | head -n 1)|" /opt/hakerl/deploy/cloudflared/config.yml > /etc/cloudflared/config.yml && cat /etc/cloudflared/config.yml
   ```

   In der Ausgabe steht bei `credentials-file:` eine Datei aus `/root/.cloudflared`, bei `hostname:` dein Name.

5. Hakerl nur noch für den Server selbst erreichbar machen und ihm sagen, dass ein Proxy davor steht:

   ```bash
   cd /opt/hakerl && sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=127.0.0.1|; s|^HAKERL_PORT=.*|HAKERL_PORT=8080|; s|^TRUST_PROXY_HOPS=.*|TRUST_PROXY_HOPS=2|" .env && docker compose up -d --wait
   ```

6. Den Tunnel als Dienst starten. Er startet auch nach einem Neustart des Servers:

   ```bash
   cloudflared service install && systemctl enable --now cloudflared
   ```

7. Im Konto von Cloudflare für die Domain einschalten: unter „SSL/TLS“ → „Edge Certificates“ die Schalter „Always Use HTTPS“ und „HTTP Strict Transport Security (HSTS)“.

8. Prüfen:

   ```bash
   curl -fsS https://hakerl.firma.example/api/health
   ```

9. Weiter mit Abschnitt 5.

## 5. Öffentlichen Modus einschalten

Erst jetzt, wenn Hakerl über HTTPS antwortet:

1. Den öffentlichen Modus einschalten:

   ```bash
   cd /opt/hakerl && (grep -q "^PUBLIC_MODE=" .env || echo "PUBLIC_MODE=false" >> .env) && sed -i "s|^PUBLIC_MODE=.*|PUBLIC_MODE=true|" .env && docker compose up -d --wait
   ```

2. Das ändert sich:

   | Regel | Wirkung |
   | --- | --- |
   | Zwei-Faktor-Anmeldung für alle | Ohne zweiten Faktor meldet sich niemand an. Wer noch keinen hat, richtet ihn nach dem Passwort ein und kommt vorher an keine Daten. |
   | Cookies nur über HTTPS | Die Anmeldung funktioniert nur noch über `https://hakerl.firma.example`, nicht mehr über `http://<Adresse>:8080`. |
   | Höchstens fünf Anmeldeversuche je Minute und Adresse | Dazu kommt wie bisher die Sperre des Kontos für 15 Minuten nach fünf falschen Passwörtern. |

3. Im Browser `https://hakerl.firma.example` öffnen und anmelden. Hakerl fragt nach dem Passwort den Code der App ab.

4. Auf Wunsch bequemer: Jeder legt unter „Einstellungen“ → „Sicherheit“ → „Face ID, Fingerabdruck, Passkeys“ einen Passkey an (I13) und meldet sich danach mit Fingerabdruck, Gesicht oder Sicherheitsschlüssel an, ohne Passwort und Code. Voraussetzung ist, dass unter „System“ → „Adresse der App“ genau diese Adresse steht. Ein Passkey gilt nur unter der Adresse, für die er angelegt wurde: Zieht Hakerl um, legt jeder neue an.

## 6. Härtung

1. Firewall am Server: nur SSH, 80 und 443. Für Variante C entfallen 80 und 443:

   ```bash
   apt-get install -y ufw && ufw default deny incoming && ufw default allow outgoing && ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
   ```

   Nur für Variante B mit einem Proxy auf einem anderen Gerät: Der Port von Hakerl bleibt im internen Netz offen und soll nur für dieses Gerät gelten. Docker umgeht `ufw` bei den eigenen Ports; die Regel gehört deshalb in die Kette `DOCKER-USER`. Ein kleiner Dienst setzt sie bei jedem Start des Servers. Die Adresse des Proxys in der ersten Zeile anpassen, bei einem anderen `HAKERL_PORT` auch den Port in der zweiten:

   ```bash
   PROXY=192.168.10.1
   PORT=8080
   sed "s/192.168.10.1/$PROXY/; s/--ctorigdstport 8080/--ctorigdstport $PORT/" /opt/hakerl/deploy/systemd/hakerl-firewall.service > /etc/systemd/system/hakerl-firewall.service && systemctl daemon-reload && systemctl enable --now hakerl-firewall.service
   ```

   In den Varianten A und C ist der Port von Hakerl durch `HAKERL_BIND=127.0.0.1` von außen nicht erreichbar.

2. Automatische Sicherheitsupdates für Debian:

   ```bash
   apt-get install -y unattended-upgrades && printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades && systemctl enable --now unattended-upgrades
   ```

3. SSH nur mit Schlüssel. Vorher prüfen, dass die Anmeldung mit deinem Schlüssel funktioniert; sonst sperrst du dich aus:

   ```bash
   echo "PasswordAuthentication no" > /etc/ssh/sshd_config.d/10-hakerl.conf && sshd -t && systemctl reload ssh
   ```

4. Fehlversuche an SSH sperren:

   ```bash
   apt-get install -y fail2ban && printf '[sshd]\nenabled = true\nbackend = systemd\n' > /etc/fail2ban/jail.d/sshd.local && systemctl restart fail2ban
   ```

5. Die Sperre nach Fehlversuchen in Hakerl selbst ist eingebaut und braucht keine Einrichtung: fünf falsche Passwörter sperren das Konto für 15 Minuten, und im öffentlichen Modus sind je Adresse fünf Versuche pro Minute erlaubt.

6. Sicherungen außerhalb des Servers: `docs/SICHERUNG.md`, Abschnitt 3. Ein Server im Internet kann ausfallen oder übernommen werden; die Kopie auf dem zweiten System ist dann die einzige, die zählt.

7. Updates für Hakerl zeitnah einspielen: `docs/UPDATE.md`.

### Prüfliste vor der Freigabe

- [ ] Die Sicherung läuft jede Nacht, und eine Kopie liegt auf einem zweiten System.
- [ ] Eine Wiederherstellung wurde einmal ausprobiert.
- [ ] `https://hakerl.firma.example` zeigt ein gültiges Zertifikat; `http://` leitet auf `https://` um.
- [ ] `PUBLIC_MODE=true` steht in `/opt/hakerl/.env`, und Hakerl wurde danach neu gestartet.
- [ ] Die Anmeldung verlangt bei jedem Konto den zweiten Faktor.
- [ ] Der Port 8080 ist aus dem Internet nicht erreichbar.
- [ ] Unter „Einstellungen“ → „Sicherheit“ → „Aktive Sitzungen“ steht bei der eigenen Sitzung die eigene öffentliche Adresse, nicht `127.0.0.1` und keine Adresse, die mit `172.` beginnt.
- [ ] Die Firewall lässt nur SSH, 80 und 443 herein.
- [ ] Automatische Sicherheitsupdates sind an.
- [ ] Konten von Personen, die nicht mehr dabei sind, sind gesperrt.

## 7. Kalender-Abo und Outlook

Unter „Einstellungen“ → „Arbeitsweise“ → „Kalender-Abo“ erzeugt jeder Benutzer eine geheime Adresse für seinen Kalender. Outlook im Web und das neue Outlook holen ein Abo nicht vom Rechner des Benutzers, sondern aus der Cloud von Microsoft. Sie brauchen deshalb eine Adresse, die aus dem Internet erreichbar ist; mit den Varianten A, B und C ist das der Fall. Das klassische Outlook holt das Abo vom Rechner des Benutzers.

Die Adresse enthält ihr Geheimnis. Darum schreibt der nginx im Web-Container von Hakerl für Adressen unter `/api/calendar/` kein Zugriffsprotokoll. Was trotzdem davon weiß:

- **Variante A (Caddy):** Die Vorlage `deploy/caddy/Caddyfile` schreibt kein Zugriffsprotokoll. Wer eines einschaltet, nimmt `/api/calendar/` davon aus.
- **Variante B (eigener Proxy):** Die Vorlage `deploy/nginx/hakerl.conf` schaltet das Zugriffsprotokoll für `/api/calendar/` ab, auf Port 443 und auf Port 80. Auf Port 80 zählt das auch: Manche Kalender fragen eine Adresse mit `webcal://` über http an, und nginx schreibt die Anfrage vor der Umleitung auf https ins Protokoll. Wer eine ältere Fassung der Vorlage im Einsatz hat, übernimmt beide Blöcke `location /api/calendar/` daraus. Bei einem anderen Proxy oder einer Firewall das Protokoll für diesen Pfad dort abschalten.
- **Variante C (Cloudflare Tunnel):** Cloudflare sieht jede Adresse, auch die des Abos, weil es die Verbindung entschlüsselt.
- **Alle Varianten:** Antwortet die API nicht, schreibt nginx die Adresse in sein Fehlerprotokoll im Web-Container, bei Variante B auch der eigene nginx in seines. Diese Protokolle liegen nur am Server.

Kennt jemand Fremdes eine Adresse, erzeugt der Benutzer unter „Kalender-Abo“ eine neue; die alte gilt dann sofort nicht mehr. Sperrt ein Admin ein Konto oder setzt er das Passwort neu, endet das Abo ebenfalls.

## 8. Schnell erfassen vom Handy

Am Android-Handy legt „Teilen“ → „Hakerl“ eine Aufgabe in „Meine Aufgaben“, am iPhone ein Kurzbefehl mit einem Zugriffstoken. Beides geht über die öffentliche Adresse mit HTTPS; am Server ist nichts weiter zu tun. Die Schritte für die Benutzer stehen in `docs/HANDY.md`.

## Prüfen

- Hakerl antwortet über HTTPS:

  ```bash
  curl -fsS https://hakerl.firma.example/api/health
  ```

- Der Aufruf über HTTP wird umgeleitet. Die Antwort beginnt mit `HTTP/1.1 301` oder `308` und nennt unter `location:` die Adresse mit `https://`:

  ```bash
  curl -sI http://hakerl.firma.example/ | head -n 5
  ```

- Der Browser bekommt die Anweisung, immer HTTPS zu nehmen. Die Ausgabe enthält `strict-transport-security`:

  ```bash
  curl -sI https://hakerl.firma.example/ | grep -i strict-transport-security
  ```

- Der öffentliche Modus ist an. Die Ausgabe ist `true`:

  ```bash
  cd /opt/hakerl && docker compose exec api printenv PUBLIC_MODE
  ```

- Der Port von Hakerl ist von außen zu. Von einem Rechner außerhalb, mit der öffentlichen Adresse des Servers; der Befehl endet nach fünf Sekunden mit einem Fehler:

  ```bash
  curl -m 5 http://203.0.113.10:8080/api/health
  ```

- Hakerl sieht die echte Adresse der Benutzer: siehe Prüfliste, Punkt „Aktive Sitzungen“.

- Der äußere Proxy lässt die Echtzeit-Verbindung unter `/api/live` durch. Den Namen anpassen; die erste Zeile der Antwort ist `HTTP/1.1 101 Switching Protocols`:

  ```bash
  NAME=hakerl.firma.example
  curl -s -i -N -m 5 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "Origin: https://$NAME" "https://$NAME/api/live" | head -n 1
  ```

  Steht dort `400`, `404` oder `426`, leitet der Proxy `Upgrade` und `Connection` nicht weiter. Siehe Abschnitt 3, Tabelle der Anforderungen.

## Fehlersuche

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| Caddy bekommt kein Zertifikat | `journalctl -u caddy -n 50 --no-pager` zeigt den Grund. Meist zeigt der DNS-Eintrag nicht auf den Server, oder Port 80 kommt nicht an. |
| Anmelden und Speichern scheitern, in der Antwort steht `Request from a foreign origin` | Der Proxy gibt den Namen nicht unverändert weiter oder setzt `X-Forwarded-Proto` nicht. Siehe Tabelle in Abschnitt 3. Bei nginx: `proxy_set_header Host $http_host;`. |
| Nach der Anmeldung erscheint sofort wieder die Anmeldung | Hakerl wird über `http://` aufgerufen, der öffentliche Modus erlaubt Cookies aber nur über HTTPS. Die Adresse mit `https://` nehmen. Hinter einem eigenen Proxy: `X-Forwarded-Proto: https` fehlt. |
| „Zu viele Versuche“ bei allen Benutzern zugleich | Hakerl sieht für alle dieselbe Adresse. `TRUST_PROXY_HOPS` in `.env` ist zu klein, oder der Proxy setzt `X-Forwarded-For` nicht. |
| `502 Bad Gateway` vom Proxy | Hakerl läuft nicht (`docker compose ps`), oder Adresse und Port im Proxy passen nicht zu `HAKERL_BIND` und `HAKERL_PORT`. |
| `413` beim Hochladen einer Datei | Der Proxy begrenzt die Größe. Bei nginx `client_max_body_size` erhöhen, mindestens auf `ATTACHMENT_MAX_MB`. |
| Hakerl startet nach `PUBLIC_MODE=true` nicht | `APP_SECRET` fehlt. Abschnitt 1, Schritt 4. |
| Ein Benutzer hat Handy und Wiederherstellungscodes verloren | Ein Admin wählt unter „Einstellungen“ → „Benutzer“ bei dem Konto „Zwei-Faktor zurücksetzen“. Für den einzigen Admin: `cd /opt/hakerl && docker compose exec api pnpm cli two-factor:reset --email chef@firma.example`. |
| Der Tunnel von Cloudflare verbindet sich nicht | `journalctl -u cloudflared -n 50 --no-pager`. Ausgehend muss TCP und UDP 7844 frei sein. |
| Zurück ins interne Netz | `PUBLIC_MODE=false`, `HAKERL_BIND=0.0.0.0` und `TRUST_PROXY_HOPS=1` in `.env` setzen, dann `docker compose up -d --wait`. Den Proxy oder Tunnel abschalten. |
