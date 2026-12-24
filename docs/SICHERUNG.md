# Sicherung und Wiederherstellung (I3)

Diese Anleitung zeigt, wie du Hakerl sicherst und eine Sicherung zurückspielst. Zielsystem ist Debian 12 oder neuer. Alle Befehle laufen als `root` im Ordner von Hakerl, in dieser Anleitung `/opt/hakerl`.

## Was gesichert wird

Ein Befehl schreibt ein Archiv `hakerl-JJJJ-MM-TT_HHMMSS.tar.gz`. Es enthält:

| Teil | Inhalt |
| --- | --- |
| `db.dump` | Die ganze Datenbank: Benutzer, Projekte, Aufgaben, Kommentare, Einstellungen. |
| `attachments.tar` | Alle Dateien, die an Aufgaben hängen. |
| `env` | Die Datei `.env` mit dem Passwort der Datenbank und mit `APP_SECRET`. |
| `MANIFEST` | Zeitpunkt, Version und Zahlen zur Kontrolle. |

Wichtig:

- Das Archiv enthält Geheimnisse. Es wird nur für `root` lesbar angelegt. Gib es nicht weiter und lege Kopien nur an sichere Orte.
- Ohne `APP_SECRET` sind der KI-Schlüssel, die Zwei-Faktor-Anmeldung, das Passwort des E-Mail-Servers, der private Schlüssel für Push, die Adressen der Teams-Kanäle, der Clientschlüssel von Microsoft, das Passwort des Postfachs für Aufgaben und die Adressen fremder Kalender (F8) nach einer Wiederherstellung nicht lesbar. Deshalb ist die `.env` Teil des Archivs. Ist das alte `APP_SECRET` verloren, müssen sie neu eingegeben werden: das Passwort unter „System“ → „E-Mail-Server“, für Push „Neue Schlüssel erzeugen“ (danach schaltet jeder Push neu ein), die Teams-Adresse in den Einstellungen jedes Projekts, Microsoft und Postfach unter „System“, fremde Kalender trägt jeder unter „Arbeitsweise“ neu ein (`docs/ANBINDUNGEN.md`).
- Der Export in der Oberfläche (Einstellungen → Export) ist keine Sicherung. Er enthält weder Dateien noch Konten.

## 1. Sicherung von Hand

1. In den Ordner von Hakerl wechseln:

   ```bash
   cd /opt/hakerl
   ```

2. Sicherung anlegen. Hakerl läuft dabei weiter:

   ```bash
   ./scripts/backup.sh
   ```

   Das Archiv liegt danach im Ordner `backups`. Während der Sicherung braucht der Zielordner etwa doppelt so viel Platz wie das fertige Archiv. Am Ende steht eine Zeile wie:

   ```text
   Sicherung fertig: /opt/hakerl/backups/hakerl-2026-11-27_031500.tar.gz (4,2M)
   ```

3. Anderer Ort für die Archive, zum Beispiel eine zweite Platte:

   ```bash
   ./scripts/backup.sh /mnt/sicherung/hakerl
   ```

## 2. Sicherung jede Nacht (systemd-Timer)

Der Timer startet die Sicherung jede Nacht um 03:15 Uhr. Die Archive liegen in `/var/backups/hakerl`. Archive, die älter als 14 Tage sind, werden dabei gelöscht. Die Vorlagen für Dienst und Timer liegen im Repo unter `deploy/systemd`.

1. Dienst und Timer einrichten und die Sicherung einmal sofort starten:

   ```bash
   cp /opt/hakerl/deploy/systemd/hakerl-backup.service /opt/hakerl/deploy/systemd/hakerl-backup.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now hakerl-backup.timer && systemctl start hakerl-backup.service
   ```

2. Nachsehen, ob es geklappt hat:

   ```bash
   systemctl status hakerl-backup.service --no-pager; ls -lh /var/backups/hakerl
   ```

3. Nur bei Bedarf: eine andere Aufbewahrung, hier 30 Tage:

   ```bash
   sed -i "s/--keep-days [0-9]*/--keep-days 30/" /etc/systemd/system/hakerl-backup.service && systemctl daemon-reload
   ```

4. Nur bei Bedarf: eine andere Uhrzeit, hier 01:30 Uhr:

   ```bash
   sed -i "s/^OnCalendar=.*/OnCalendar=*-*-* 01:30:00/" /etc/systemd/system/hakerl-backup.timer && systemctl daemon-reload && systemctl restart hakerl-backup.timer
   ```

Der Timer holt eine Sicherung nach, wenn der Server zur eingestellten Zeit aus war.

### Der Wächter (I11)

- „Einstellungen“ → „System“ → „Sicherung“ zeigt Admins die letzte gute Sicherung mit Zeit und Größe.
- Ist sie älter als 36 Stunden oder ist der letzte Lauf fehlgeschlagen, bekommen alle Admins eine Benachrichtigung, höchstens eine am Tag.
- Dafür schreibt `./scripts/backup.sh` nach jedem Lauf Zeit, Größe und Ergebnis in den Ordner `update/status`. Hakerl liest das nur. Es hat keinen Zugriff auf die Archive.
- Der Wächter sieht nicht, ob die Kopie auf dem zweiten System (Abschnitt 3) ankommt.

## 3. Kopie auf ein zweites System

Eine Sicherung auf demselben Server hilft nicht, wenn der Server ausfällt. Kopiere die Archive deshalb jede Nacht auf ein zweites System. Das Beispiel nutzt `rsync` über SSH; das zweite System heißt hier `sicherung.example.com`, der Benutzer dort `backup`.

1. `rsync` installieren und einen SSH-Schlüssel ohne Passwort für `root` anlegen:

   ```bash
   apt-get update && apt-get install -y rsync && ssh-keygen -t ed25519 -N "" -f /root/.ssh/hakerl-backup
   ```

2. Den öffentlichen Schlüssel auf das zweite System bringen. Der Befehl fragt einmal nach dem Passwort des Benutzers dort:

   ```bash
   ssh-copy-id -i /root/.ssh/hakerl-backup.pub backup@sicherung.example.com
   ```

3. Die Kopie an die nächtliche Sicherung hängen und einmal ausprobieren. Das Ziel in der ersten Zeile anpassen. Die zweite Zeile sagt, nach wie vielen Tagen ein Archiv am zweiten System gelöscht wird:

   ```bash
   ZIEL=backup@sicherung.example.com
   TAGE=14
   mkdir -p /etc/systemd/system/hakerl-backup.service.d && sed "s/backup@sicherung.example.com/$ZIEL/g; s/-mtime +14/-mtime +$TAGE/" /opt/hakerl/deploy/systemd/hakerl-backup-kopie.conf > /etc/systemd/system/hakerl-backup.service.d/kopie.conf && systemctl daemon-reload && systemctl start hakerl-backup.service
   ```

4. Nachsehen, ob die Archive am zweiten System angekommen sind:

   ```bash
   ssh -i /root/.ssh/hakerl-backup backup@sicherung.example.com "ls -lh hakerl"
   ```

Am zweiten System liegen die Archive im Ordner `hakerl` des Benutzers. Die Kopie fügt nur hinzu: Was am Server fehlt, wird am zweiten System nicht gelöscht. Ein neu aufgesetzter Server oder ein leerer Ordner kostet deshalb nie die Archive, die dort schon liegen. Alte Archive verschwinden dort nach ihrem Alter.

## 4. Wiederherstellung am selben Server

Die Wiederherstellung ersetzt alle Daten der Installation durch die des Archivs. Was seit der Sicherung dazugekommen ist, geht verloren.

1. In den Ordner von Hakerl wechseln und das Archiv zurückspielen:

   ```bash
   cd /opt/hakerl && ./scripts/restore.sh /var/backups/hakerl/hakerl-2026-11-27_031500.tar.gz
   ```

2. Das Skript zeigt, was im Archiv steht, und fragt nach. Tippe `ja`.

3. Am Ende stehen Zeilen wie:

   ```text
   Die Daten sind zurück: 6 Benutzer, 9 Projekte, 214 Aufgaben.
   Hakerl starten ...
   Wiederherstellung fertig.
   ```

Das Skript hält Hakerl an, spielt Datenbank und Anhänge zurück und startet Hakerl wieder. Ein Archiv aus einer älteren Version wird beim Start auf den Stand der installierten Version gebracht.

## 5. Wiederherstellung auf einem leeren Server

1. Docker installieren und Hakerl holen, wie in `docs/INSTALL.md`, Abschnitt 2 und Abschnitt 3, Schritte 1 bis 3. Die Datei `.env` (Schritt 4 dort) dabei **nicht** anlegen: Sie kommt aus dem Archiv.

2. Alle Archive vom zweiten System holen. Der Befehl fragt nach dem Passwort des Benutzers dort; der Schlüssel des alten Servers ist mit dem Server verloren:

   ```bash
   apt-get update && apt-get install -y rsync && mkdir -p /var/backups/hakerl && rsync -a backup@sicherung.example.com:hakerl/ /var/backups/hakerl/ && ls -lh /var/backups/hakerl
   ```

3. Das neueste Archiv zurückspielen, noch ohne Hakerl zu starten:

   ```bash
   cd /opt/hakerl && ./scripts/restore.sh "$(ls -t /var/backups/hakerl/hakerl-*.tar.gz | head -n 1)" --yes --no-start
   ```

   Das Skript übernimmt die `.env` aus dem Archiv, baut Hakerl und spielt die Daten zurück. Der erste Lauf dauert einige Minuten. Am Ende steht `Die Daten sind zurück:` mit den Zahlen.

4. Die `.env` stammt vom alten Server. Adresse und Port ansehen:

   ```bash
   grep -E "^(HAKERL_BIND|HAKERL_PORT|PUBLIC_MODE)=" /opt/hakerl/.env
   ```

   Steht bei `HAKERL_BIND` eine Adresse, die der neue Server noch nicht hat, kann Hakerl nicht starten. Für einen Tunnel (`10.8.0.1`) zuerst `docs/BETRIEB-WIREGUARD.md`, Abschnitt 2, Schritte 1 bis 5. Für einen Proxy am selben Server (`127.0.0.1`) danach den Proxy neu einrichten: `docs/BETRIEB-INTERNET.md`.

5. Hakerl starten:

   ```bash
   cd /opt/hakerl && docker compose up -d --wait
   ```

6. Die nächtliche Sicherung und die Kopie auf das zweite System neu einrichten: Abschnitt 2 und Abschnitt 3. Der neue Server bekommt dabei einen neuen Schlüssel.

## Auskunft für ein Konto

Jeder Benutzer lädt die Auskunft über seine Daten selbst unter „Einstellungen“ → „Sicherheit“. Für ein gesperrtes oder ausgeschiedenes Konto schreibt der Server sie in eine Datei. Der Befehl gibt nur die Datei aus; Meldungen gehen auf den Fehlerkanal:

```bash
cd /opt/hakerl && docker compose exec -T api pnpm --silent cli user:data-export --email anna@firma.example > auskunft-anna.json
```

Die Datei enthält persönliche Daten. Gib sie nur der betroffenen Person und lösche sie danach:

```bash
shred -u auskunft-anna.json
```

Der Abruf steht im Protokoll unter „Einstellungen“ → „Protokoll“ als „Auskunft heruntergeladen“.

## Löschung eines Kontos

Ein Konto löscht ein Admin unter „Einstellungen“ → „Benutzer“, wenn es gesperrt ist: Menü der Zeile → „Endgültig löschen“, dann den Namen eingeben. Projekte, die auch andere sehen, bekommen vorher unter „Einstellungen“ → „Projekte“ einen neuen Besitzer. Zwei Dinge bleiben:

- Sicherungen enthalten das Konto weiter, bis sie nach deiner Regel gelöscht werden (Abschnitt 2 und 3). Wer eine Löschung sofort auch in den Sicherungen braucht, löscht die älteren Archive von Hand.
- Ein „@Name“ im Text eines Kommentars und ein Name im Titel einer Aufgabe bleiben, was sie sind: Text.

## Prüfen

- Die Sicherung ist in Ordnung, wenn `./scripts/backup.sh` mit `Sicherung fertig:` endet. Das Skript liest die Datenbank-Sicherung dabei einmal zurück; ein beschädigtes Archiv fällt sofort auf.
- Inhalt eines Archivs ansehen, ohne etwas zu ändern:

  ```bash
  tar -xzOf /var/backups/hakerl/hakerl-2026-11-27_031500.tar.gz MANIFEST
  ```

- Nach einer Wiederherstellung: anmelden, ein Projekt öffnen, einen Anhang herunterladen. Der Zustand der Dienste:

  ```bash
  docker compose ps
  ```

- Spiele einmal im Jahr eine Sicherung auf einem zweiten Rechner zurück (Abschnitt 5). Erst dann weißt du, dass sie taugt.
- Die CI des Projekts spielt Sicherung und Wiederherstellung bei jeder Änderung durch, mit `scripts/check-backup.sh`. Dieses Skript löscht die Installation und holt sie aus der Sicherung zurück. Starte es nie auf dem Server mit den echten Daten.

## Fehlersuche

| Meldung | Ursache und Abhilfe |
| --- | --- |
| „Hakerl hat noch keine Sicherung gesehen“, obwohl der Timer läuft | Die letzte Sicherung stammt aus der Zeit vor Version 1.12.0. Einmal `systemctl start hakerl-backup.service` ausführen. |
| Hakerl meldet, dass die Sicherung fehlgeschlagen ist | `journalctl -u hakerl-backup.service -n 50 --no-pager` zeigt den Grund. |
| `Die Datei .env fehlt.` | Das Skript läuft nicht im Ordner einer Installation. Wechsle nach `/opt/hakerl`. |
| `Die Datenbank lässt sich nicht starten` | `docker compose logs db` zeigt den Grund. Oft ist die Platte voll: `df -h`. |
| `Die Anhänge ließen sich nicht sichern` | Das Abbild `hakerl-api` fehlt. Einmal `docker compose build api` ausführen. |
| `In .env steht ein anderes APP_SECRET als im Archiv.` | Am Server liegt eine andere `.env` als zur Zeit der Sicherung. Mit `--env` übernimmt das Skript die `.env` aus dem Archiv; die bisherige bleibt als `.env.vor-wiederherstellung-<Zeitpunkt>` liegen. Das Passwort der Datenbank stellt das Skript dabei auf den Wert der neuen `.env`. |
| `Die Datenbank-Sicherung im Archiv ist nicht lesbar` | Das Archiv ist beschädigt, oder es stammt von einer neueren Version von Hakerl mit neuerer Datenbank. Erst Hakerl aktualisieren (`docs/UPDATE.md`), dann zurückspielen. Bis dahin wurde nichts geändert. |
| `Das ist kein Archiv von Hakerl, oder es ist beschädigt` | Die Datei ist unvollständig, zum Beispiel nach einer abgebrochenen Kopie. Nimm ein anderes Archiv. |
| Anmeldung mit zweitem Faktor scheitert nach der Wiederherstellung | `APP_SECRET` stimmt nicht mit dem der Sicherung überein. Wiederherstellung mit `--env` wiederholen. Ist der Wert verloren: `docker compose exec api pnpm cli two-factor:reset --email <Adresse>` je Konto, und den KI-Schlüssel neu eintragen. |
| `Hakerl startet nicht. Die Daten sind zurück` | Die Meldung nennt den Grund. Meist passt `HAKERL_BIND` oder `HAKERL_PORT` aus dem Archiv nicht zum neuen Server: Abschnitt 5, Schritt 4. Sonst zeigt `docker compose logs --tail 100 api` den Grund. |
| `Das Archiv ließ sich nicht schreiben` | Die Platte im Zielordner ist voll: `df -h`. Alte Archive löschen oder `--keep-days` verkleinern. Ein halb geschriebenes Archiv bleibt nicht liegen. |
