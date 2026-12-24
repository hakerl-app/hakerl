# Installation am Server (I7)

Diese Anleitung bringt Hakerl auf einen eigenen Server. Zielsystem ist Debian 12 oder neuer. Alle Befehle laufen als `root`. Hakerl liegt danach im Ordner `/opt/hakerl`.

Nach dieser Anleitung ist Hakerl im internen Netz erreichbar. Für den Zugriff aus dem Internet gilt zusätzlich `docs/BETRIEB-INTERNET.md`.

## 1. Voraussetzungen

| Was | Empfehlung |
| --- | --- |
| System | Debian 12 oder neuer, 64 Bit (amd64 oder arm64), Root-Zugang |
| Prozessor | 2 Kerne |
| Arbeitsspeicher | 4 GB. Im Betrieb braucht Hakerl etwa 0,5 GB; der erste Start baut die Abbilder und braucht mehr. |
| Platte | 20 GB frei. Dazu kommt der Platz für Anhänge und Sicherungen. |

Ports:

| Richtung | Port | Zweck |
| --- | --- | --- |
| eingehend | TCP 8080 | Hakerl im Browser. Der Port lässt sich in `.env` ändern (`HAKERL_PORT`). |
| eingehend | TCP 22 | SSH für die Verwaltung |
| ausgehend | TCP 443 | Docker, GitHub und Pakete beim Installieren; `api.anthropic.com` für die KI |
| ausgehend | TCP 22 | `github.com`: das Repo mit dem Schlüssel des Servers holen und aktualisieren |
| ausgehend | TCP 80 | Paketquellen von Debian |
| ausgehend | TCP 443 | Ziele der Webhooks (F5): jede öffentliche Adresse, die ein Benutzer einträgt. Nur wenn ein Admin Webhooks unter „System“ erlaubt hat. |
| ausgehend | TCP 587 oder 465 | Der E-Mail-Server für Benachrichtigungen per E-Mail, nur wenn er eingerichtet ist (Abschnitt 7) |
| ausgehend | TCP 443 | Push-Dienste der Browser: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com`, `*.notify.windows.com`; Teams-Workflows: `*.logic.azure.com`, `*.api.powerplatform.com`. Nur wenn Push oder ein Teams-Kanal eingerichtet ist. |

Dazu braucht der Server wie jeder andere DNS und eine Zeitquelle (NTP).

Optional: ein Name im internen DNS, zum Beispiel `hakerl.firma.example`, der auf die Adresse des Servers zeigt.

Die Uhr des Servers muss stimmen, sonst scheitert die Zwei-Faktor-Anmeldung. Prüfen:

```bash
timedatectl | grep -E "Local time|synchronized"
```

Dort soll `System clock synchronized: yes` stehen.

## 2. Docker installieren

1. Hilfsprogramme installieren:

   ```bash
   apt-get update && apt-get install -y ca-certificates curl git openssl openssh-client
   ```

2. Die Paketquelle von Docker eintragen:

   ```bash
   install -m 0755 -d /etc/apt/keyrings && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc && chmod a+r /etc/apt/keyrings/docker.asc && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
   ```

3. Docker und das Compose-Plugin installieren:

   ```bash
   apt-get update && apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   ```

4. Prüfen:

   ```bash
   docker --version && docker compose version
   ```

   Beide Zeilen zeigen eine Versionsnummer. Das Paket `docker.io` von Debian selbst ist zu alt; nimm die Paketquelle von Docker.

## 3. Hakerl holen und einstellen

1. Hakerl holen:

   ```bash
   git clone https://github.com/hakerl-app/hakerl.git /opt/hakerl
   ```

2. Die Datei `.env` mit frischen Geheimnissen erzeugen:

   ```bash
   cd /opt/hakerl && cp .env.example .env && sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|; s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -hex 32)|" .env && chmod 600 .env
   ```

   Die Datei enthält das Passwort der Datenbank und `APP_SECRET`. Mit `APP_SECRET` verschlüsselt Hakerl den KI-Schlüssel und die Zwei-Faktor-Anmeldung. Ändere den Wert später nicht mehr.

3. Nur bei Bedarf: einen anderen Port wählen, zum Beispiel 80:

   ```bash
   sed -i "s|^HAKERL_PORT=.*|HAKERL_PORT=80|" /opt/hakerl/.env
   ```

   Alle Einstellungen sind in der Datei `.env` beschrieben.

4. Nur für einen Server mit öffentlicher Adresse, zum Beispiel einen gemieteten Server: Hakerl zuerst nur für den Server selbst erreichbar machen. Sonst wäre es nach dem Start für das ganze Internet offen, ohne Verschlüsselung:

   ```bash
   sed -i "s|^HAKERL_BIND=.*|HAKERL_BIND=127.0.0.1|" /opt/hakerl/.env
   ```

   Danach folgt Abschnitt 4 und dann zuerst der Weg nach außen: `docs/BETRIEB-WIREGUARD.md` (Tunnel) oder `docs/BETRIEB-INTERNET.md` (HTTPS). Die erste Anmeldung (Abschnitt 5) und der KI-Schlüssel (Abschnitt 6) kommen erst, wenn dieser Weg steht.

## 4. Starten und den ersten Admin anlegen

1. Hakerl bauen und starten. Der erste Lauf dauert 5 bis 15 Minuten:

   ```bash
   cd /opt/hakerl && docker compose up -d --build --wait
   ```

   Am Ende stehen die drei Dienste `db`, `api` und `web` mit dem Wort `Healthy` da.

2. Den ersten Admin anlegen. Adresse und Name anpassen:

   ```bash
   docker compose exec api pnpm cli admin:create --email chef@firma.example --name "Vorname Nachname"
   ```

   Die Ausgabe enthält das vorläufige Passwort. Es wird nur dieses eine Mal gezeigt:

   ```text
   Admin angelegt: Vorname Nachname <chef@firma.example>
   Vorläufiges Passwort: Xk3…
   Das Passwort wird nur dieses eine Mal gezeigt. Bei der ersten Anmeldung muss es geändert werden.
   ```

## 5. Erste Anmeldung, Benutzer und Kunden

1. Die Adresse des Servers anzeigen:

   ```bash
   hostname -I
   ```

2. Im Browser `http://<Adresse des Servers>:8080` öffnen. Bei einem Server mit öffentlicher Adresse stattdessen die Adresse aus `docs/BETRIEB-WIREGUARD.md` oder `docs/BETRIEB-INTERNET.md` nehmen. Mit der E-Mail-Adresse und dem vorläufigen Passwort anmelden. Hakerl verlangt sofort ein eigenes Passwort mit mindestens 12 Zeichen.

3. Benutzer anlegen: „Einstellungen“ → „Benutzer“ → „Benutzer anlegen“. Hakerl zeigt für jedes neue Konto einmal ein vorläufiges Passwort. Ist ein Mailserver eingerichtet, bekommt die Person es auch per E-Mail; sonst gib es ihr weiter. Sie ändert es bei der ersten Anmeldung.

4. Kunden anlegen: „Einstellungen“ → „Kunden“ → „Kunde anlegen“, mit Name und Kürzel.

5. Empfohlen für jedes Konto: „Einstellungen“ → „Sicherheit“ → „Zwei-Faktor-Anmeldung“ einrichten. Unter „Einstellungen“ → „Benutzer“ → „Anmeldung“ machst du sie für alle zur Pflicht.

## 6. KI einschalten

Die KI ist nach der Installation aus. Sie braucht einen API-Schlüssel von Anthropic. Die Kosten rechnet Anthropic nach Verbrauch ab.

1. Bei Anthropic einen API-Schlüssel erzeugen: in der Konsole unter `https://console.anthropic.com` im Bereich „API keys“.

2. In Hakerl „Einstellungen“ → „KI“ öffnen. Bei „API-Schlüssel“ „Hinterlegen“ wählen, den Schlüssel in das Feld „Neuer Schlüssel“ einfügen und speichern. Der Schlüssel wird verschlüsselt gespeichert und nie wieder angezeigt.

3. Unter „Budget“ das „Monatsbudget in US-Dollar“ setzen. Vorgabe sind 20 US-Dollar. Ist das Budget erreicht, ist die KI bis zum Monatsende für alle gesperrt.

4. Unter „Allgemein“ auf „Verbindung prüfen“ tippen (I12). Hakerl ruft jedes eingestellte Modell einmal kurz auf und nennt das Ergebnis. Das kostet weniger als einen Cent, mit erlaubter Websuche ein bis zwei Cent mehr.

5. Den Schalter „KI-Funktionen“ einschalten.

Texte von Aufgaben gehen dabei an Anthropic, Anhänge nie. In jedem Projekt lässt sich die KI einzeln abschalten. Modelle und Preise stehen auf derselben Seite unter „Modelle“; passe die Preise an, wenn Anthropic sie ändert.

Auf Wunsch schlägt die KI beim Ausarbeiten einer Aufgabe im Netz nach. Dazu in der Konsole von Anthropic die Websuche („Web search“) erlauben und in Hakerl unter „Allgemein“ den Schalter „Websuche erlauben“ einschalten. Dort stehen auch die Grenzen: Suchen je Aufruf, Preis und auf Wunsch nur bestimmte Seiten. Die Suchwörter verlassen dabei das Haus.

## 7. E-Mail, Push und Teams einrichten

Benachrichtigungen erscheinen immer in der App an der Glocke. Dazu kommen drei Wege, jeder einzeln: E-Mail, Push-Nachrichten im Browser und am Handy, und ein Kanal in Microsoft Teams je Projekt. Alle drei sind nach der Installation aus. Sie brauchen `APP_SECRET` in `.env`, weil Passwörter, Schlüssel und Adressen verschlüsselt gespeichert werden. Änderungen in Hakerl gelten sofort, ohne Neustart.

1. Die Adresse der App setzen: „Einstellungen“ → „System“, Feld „Adresse“, zum Beispiel `https://hakerl.firma.example`. Sie steht in den Links in E-Mails und Teams. Enter speichert.

2. E-Mail: Auf derselben Seite unter „E-Mail-Server“ Server, Port, Verschlüsselung (TLS meist mit Port 465, STARTTLS meist mit Port 587), Benutzer, Passwort und den Absender eintragen und „Speichern“ wählen. Dann „Test-E-Mail an mich senden“. Die Mail geht an die Adresse, mit der du angemeldet bist. Das Zertifikat des Mailservers wird immer geprüft.

3. Push: Auf derselben Seite unter „Push“ den Schalter „Push-Nachrichten“ einschalten. Der Server erzeugt dabei seine Schlüssel. Push braucht HTTPS (`docs/BETRIEB-INTERNET.md` oder `docs/BETRIEB-WIREGUARD.md`, Abschnitt 5). Jeder schaltet Push dann selbst ein: „Einstellungen“ → „Benachrichtigungen“ → „Push“ → „Einschalten“. Am iPhone und iPad geht das nur, wenn Hakerl über „Zum Home-Bildschirm“ als App installiert ist.

4. Teams: In Microsoft Teams im gewünschten Kanal unter „Workflows“ die Vorlage „Bei Empfang einer Webhookanforderung in einem Kanal posten“ anlegen und die Adresse kopieren. In Hakerl öffnet der Besitzer des Projekts „Einstellungen“ des Projekts → „Teams-Kanal“, fügt die Adresse ein, drückt Enter und wählt „Test-Nachricht senden“. Alle im Kanal sehen Titel, Projekt und Fälligkeit der Aufgaben, nie Beschreibungen, Kommentare oder Anhänge.

5. Jeder wählt unter „Einstellungen“ → „Benachrichtigungen“, welche Arten auf welchem Weg kommen. E-Mail ist für alle zuerst aus und kommt „Sofort“ oder „Täglich um 7 Uhr“. Dort steht auch der Wochenbericht, der jeden Freitag um 15 Uhr kommt.

### Prüfen

- Eine Test-E-Mail vom Server aus, an eine Adresse deiner Wahl:

  ```bash
  cd /opt/hakerl && docker compose exec -T api pnpm cli mail:test admin@firma.example
  ```

  Die Antwort ist `Test-E-Mail an admin@firma.example gesendet.` Sonst steht dort der Grund, zum Beispiel `SMTP 535` für eine falsche Anmeldung.

- Die Echtzeit-Verbindung kommt durch. Den Namen in der ersten Zeile anpassen; ohne HTTPS im Netz `http://<Adresse>:8080` statt `https://$NAME`:

  ```bash
  NAME=hakerl.firma.example
  curl -s -i -N -m 5 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H "Origin: https://$NAME" "https://$NAME/api/live" | head -n 1
  ```

  Die erste Zeile ist `HTTP/1.1 101 Switching Protocols`. Ohne Anmeldung schließt Hakerl die Verbindung danach gleich wieder; das ist richtig.

### Fehlersuche

Was beim Senden schiefging, steht im Protokoll der API, ohne Inhalte und ohne Adressen:

```bash
cd /opt/hakerl && docker compose logs api --since 1h | grep -iE 'mail|push|teams|deliver'
```

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| `SMTP 535` | Benutzer oder Passwort am Mailserver stimmen nicht. |
| `ETIMEDOUT`, `ECONNECTION` oder `timeout` | Der Server erreicht den Mailserver nicht. Ausgehend TCP 587 oder 465 freigeben (Tabelle in Abschnitt 1). |
| `ESOCKET` oder ein Fehler zum Zertifikat | Verschlüsselung und Port passen nicht zusammen (TLS mit 465, STARTTLS mit 587), oder das Zertifikat des Mailservers ist ungültig. |
| „Push geht nur über HTTPS.“ in den Benachrichtigungen | Hakerl läuft ohne HTTPS. Erst HTTPS einrichten. |
| „Im Browser blockiert.“ | Der Browser erlaubt Hakerl keine Benachrichtigungen. In den Einstellungen des Browsers für die Seite erlauben, dann „Einschalten“. |
| `push 403` oder `key unreadable` | Die Schlüssel passen nicht mehr, zum Beispiel nach einem neuen `APP_SECRET`. Unter „System“ → „Push“ „Neue Schlüssel erzeugen“; danach schaltet jeder Push auf seinen Geräten neu ein. |
| `teams 4xx` | Teams nimmt die Nachricht nicht an, meist ist der Workflow gelöscht oder aus. Den Workflow prüfen und die Adresse neu eintragen. |
| Keine Mail und kein Eintrag im Protokoll | Der Benutzer hat E-Mail für die Art nicht eingeschaltet, oder er hat „Täglich um 7 Uhr“ gewählt. |

## 8. Autostart, Protokolle, Neustart

Hakerl startet nach einem Neustart des Servers von selbst: Docker startet beim Hochfahren, und Docker startet die drei Dienste.

1. Prüfen, dass Docker beim Hochfahren startet:

   ```bash
   systemctl is-enabled docker
   ```

   Die Antwort ist `enabled`. Sonst: `systemctl enable --now docker`.

2. Zustand der Dienste:

   ```bash
   cd /opt/hakerl && docker compose ps
   ```

3. Protokolle ansehen, hier die letzten 100 Zeilen der API:

   ```bash
   cd /opt/hakerl && docker compose logs --tail 100 api
   ```

   Laufend mitlesen, Ende mit Strg+C:

   ```bash
   cd /opt/hakerl && docker compose logs -f
   ```

   Die Protokolle wachsen nicht unbegrenzt: Je Dienst bleiben höchstens fünf Dateien mit je 10 MB.

4. Dienste neu starten:

   ```bash
   cd /opt/hakerl && docker compose restart
   ```

5. Anhalten und wieder starten. Die Daten bleiben erhalten:

   ```bash
   cd /opt/hakerl && docker compose stop
   ```

   ```bash
   cd /opt/hakerl && docker compose up -d --wait
   ```

6. Nach einer Änderung an `.env`:

   ```bash
   cd /opt/hakerl && docker compose up -d --wait
   ```

Achtung: `docker compose down -v` löscht die Datenbank und alle Anhänge. Diesen Befehl brauchst du im Betrieb nie.

## 9. Wie es weitergeht

| Thema | Anleitung |
| --- | --- |
| Sicherung jede Nacht und Wiederherstellung | `docs/SICHERUNG.md`. Richte die Sicherung gleich nach der Installation ein. |
| Neue Version einspielen | `docs/UPDATE.md`. Mit `./scripts/setup-updater.sh` geht das danach in Hakerl mit einem Knopf. |
| Zugriff aus dem Internet mit HTTPS | `docs/BETRIEB-INTERNET.md` |
| Gemieteter Server, erreichbar nur über WireGuard | `docs/BETRIEB-WIREGUARD.md` |

## Prüfen

- Alle drei Dienste sind gesund:

  ```bash
  cd /opt/hakerl && docker compose ps --format "{{.Service}}: {{.Status}}"
  ```

  Bei `db`, `api` und `web` steht `(healthy)`.

- Hakerl antwortet am Server:

  ```bash
  curl -fsS http://localhost:8080/api/health
  ```

  Die Antwort ist `{"status":"ok","checks":{"database":"ok"}}`. Mit einem anderen `HAKERL_PORT` steht dieser Port statt 8080 im Befehl.

- Im Browser erscheint unter `http://<Adresse des Servers>:8080` die Anmeldung, und der Admin kann sich anmelden.

- Nach einem Neustart des Servers (`reboot`) läuft Hakerl ohne weiteren Befehl wieder.

## Fehlersuche

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| `Permission denied (publickey)` beim Holen des Repos | Der Schlüssel ist bei GitHub nicht eingetragen. Abschnitt 3, Schritte 1 und 2 wiederholen. |
| `POSTGRES_PASSWORD fehlt in .env` | Die Datei `.env` fehlt, oder der Befehl läuft im falschen Ordner. `cd /opt/hakerl`, dann Abschnitt 3, Schritt 4. |
| `address already in use` beim Start | Der Port ist belegt. In `.env` einen anderen `HAKERL_PORT` wählen, dann `docker compose up -d --wait`. |
| Der Bau bricht ab mit `Killed` oder `exit code: 137` | Zu wenig Arbeitsspeicher. Auslagerungsspeicher anlegen: `fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo "/swapfile none swap sw 0 0" >> /etc/fstab`, dann den Start wiederholen. |
| Der Bau bricht ab mit Fehlern zum Netz (`ETIMEDOUT`, `TLS`, `registry`) | Der Server erreicht Docker Hub oder die Paketquelle von npm nicht. Ausgehend muss TCP 443 frei sein. Dann den Start wiederholen. |
| `api` bleibt auf `unhealthy` oder startet immer wieder | `docker compose logs --tail 100 api` zeigt den Grund. Häufig: In `.env` wurde nach dem ersten Start `POSTGRES_PASSWORD` geändert. Der alte Wert gilt weiter. |
| Der Browser erreicht Hakerl nicht, `curl` am Server aber schon | Eine Firewall sperrt den Port, oder `HAKERL_BIND` in `.env` steht auf `127.0.0.1` (Abschnitt 3, Schritt 6: Dann fehlt noch der Tunnel oder der Proxy davor). |
| Das Holen des Repos oder `apt-get update` bleibt hängen | Eine Firewall sperrt ausgehende Verbindungen. Nötig sind die Ports aus der Tabelle in Abschnitt 1. |
| „Am Server fehlt APP_SECRET“ in den Einstellungen | `APP_SECRET` in `.env` ist leer. Der Befehl zum Nachtragen steht in `.env.example` beim Wert `APP_SECRET`. |
| Ein Konto ist nach fünf falschen Passwörtern gesperrt | Die Sperre endet nach 15 Minuten. Sofort hilft „Passwort zurücksetzen“ unter „Einstellungen“ → „Benutzer“. |
| Das Passwort des einzigen Admins ist verloren | Einen zweiten Admin mit einer anderen Adresse anlegen (Abschnitt 4, Schritt 2) und damit das Passwort zurücksetzen. |
| Handy und Wiederherstellungscodes sind verloren | `cd /opt/hakerl && docker compose exec api pnpm cli two-factor:reset --email chef@firma.example` nimmt dem Konto den zweiten Faktor. Das Passwort bleibt. |
| Der Code der Authenticator-App wird nie angenommen | Die Uhr des Servers geht falsch. `apt-get install -y systemd-timesyncd && timedatectl set-ntp true` schaltet den Abgleich ein. |
