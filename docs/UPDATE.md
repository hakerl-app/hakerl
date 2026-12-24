# Update

Diese Anleitung spielt eine neue Version von Hakerl ein. Zielsystem ist Debian 12 oder neuer. Alle Befehle laufen als `root` im Ordner `/opt/hakerl`.

Es gibt zwei Wege: mit einem Knopf in Hakerl (Abschnitt „Update aus der App“) oder von Hand.

Der Ablauf von Hand: Sicherung, neue Version holen, bauen und starten, prüfen. Die Datenbank bringt Hakerl beim Start selbst auf den neuen Stand. Am Ende steht der Rückweg für den Fall, dass etwas nicht stimmt.

Während des Baus läuft die alte Version weiter. Beim Wechsel ist Hakerl etwa eine Minute nicht erreichbar.

## Update aus der App

Ab Version 1.11.0 geht ein Update mit einem Knopf in Hakerl: „Einstellungen“ → „System“. Dort steht auch, was neu ist. Dafür richtest du am Server einmal den Update-Dienst ein. Er läuft als `root` am Server, nicht in der App.

1. Den Dienst einrichten:

   ```bash
   cd /opt/hakerl && ./scripts/setup-updater.sh
   ```

   Am Ende steht `Der Update-Dienst ist eingerichtet.` Ab dann sucht er jeden Tag gegen 5:40 Uhr nach einer neuen Version. Installiert wird nur, wenn ein Admin es in Hakerl verlangt und dabei sein Passwort eingibt.

2. Ist eine neue Version da, steht bei „System“ das Zeichen „Update“. Auf „Auf … aktualisieren“ klicken, Passwort eingeben, „Jetzt aktualisieren“.

Der Dienst macht dann von selbst, was unten in den Abschnitten 1 bis 4 steht, in dieser Reihenfolge: neue Version bauen, sichern, wechseln, prüfen, aufräumen. Die Sicherung liegt in `/var/backups/hakerl-vor-update`; Archive, die älter als 60 Tage sind, löscht er. Startet die neue Version nicht, holt er die alte Version und die Daten der Sicherung zurück. Was in der einen Minute dazwischen eingegeben wurde, geht dabei verloren.

Steht bei der neuen Version der Punkt „Beim Update beachten“, lies ihn vor dem Klick.

**Was der Dienst installiert:** nur fertige Versionen aus dem Hauptzweig des Repos, aus dem der Server geklont ist. Fertig ist eine Version, wenn ihre Überschrift in `CHANGELOG.md` ein Datum trägt.

**Wenn etwas nicht stimmt:**

- Das Protokoll des Dienstes zeigen:

  ```bash
  journalctl -u hakerl-update -n 100 --no-pager
  ```

- „Am Server wurden Dateien von Hakerl geändert“: Der erste Befehl zeigt, welche Dateien und welche eigenen Commits es gibt. Der zweite legt geänderte Dateien beiseite; `git stash show -p` zeigt sie später wieder. Einstellungen gehören in `.env`, die Datei ist davon nicht betroffen.

  ```bash
  cd /opt/hakerl && git status --short --untracked-files=no && git log --oneline origin/main..HEAD
  ```

  ```bash
  cd /opt/hakerl && git stash
  ```

- Ein Update oder eine Suche von Hand starten, mit Ausgabe am Bildschirm:

  ```bash
  cd /opt/hakerl && ./scripts/updater.sh update
  ```

- Den Dienst entfernen. Updates gehen danach weiter von Hand:

  ```bash
  cd /opt/hakerl && ./scripts/setup-updater.sh --remove
  ```

Die Abschnitte ab hier beschreiben das Update von Hand.

## 1. Sicherung

1. Vor jedem Update eine Sicherung in einen eigenen Ordner legen:

   ```bash
   cd /opt/hakerl && ./scripts/backup.sh /var/backups/hakerl-vor-update
   ```

   Am Ende steht `Sicherung fertig:` mit dem Namen des Archivs. Ohne diese Zeile nicht weitermachen.

## 2. Neue Version holen

1. Die laufende Version für den Rückweg merken und die neue Version laden:

   ```bash
   mkdir -p /var/backups/hakerl-vor-update && git -C /opt/hakerl rev-parse HEAD > /var/backups/hakerl-vor-update/version && git -C /opt/hakerl checkout main && git -C /opt/hakerl pull --ff-only
   ```

2. Nachlesen, was sich in der neuesten Version geändert hat:

   ```bash
   awk '/^## /{n++} n>1{exit} n' /opt/hakerl/CHANGELOG.md
   ```

   Die Versionen davor stehen in derselben Datei darunter. In Hakerl siehst du die neue Version erst nach Abschnitt 3.

   Steht bei einer Version der Punkt „Beim Update beachten“, gilt er zusätzlich zu dieser Anleitung.

3. Prüfen, ob es neue Einstellungen gibt. Der Befehl zeigt Namen, die in `.env.example` stehen, aber in deiner `.env` fehlen:

   ```bash
   cd /opt/hakerl && comm -23 <(grep -oE "^[A-Z_]+=" .env.example | sort) <(grep -oE "^[A-Z_]+=" .env | sort)
   ```

   Bleibt die Ausgabe leer, ist nichts zu tun. Für einen fehlenden Wert gilt die Vorgabe. Was der Wert tut, steht in `.env.example`.

## 3. Bauen und starten

1. Neue Abbilder holen und bauen. Hakerl läuft dabei weiter:

   ```bash
   cd /opt/hakerl && docker compose pull db && docker compose build --pull
   ```

2. Auf die neue Version wechseln:

   ```bash
   cd /opt/hakerl && docker compose up -d --wait
   ```

   Die API bringt beim Start die Datenbank auf den neuen Stand (Migrationen). Dafür ist kein eigener Befehl nötig. Am Ende stehen die drei Dienste mit `Healthy` da.

## 4. Prüfen und aufräumen

1. Die Prüfungen aus dem Abschnitt „Prüfen“ unten ausführen.

2. Alte Abbilder und den Zwischenspeicher des Baus löschen. Das gibt mehrere GB frei:

   ```bash
   docker image prune -f && docker builder prune -f
   ```

## 5. Rückweg bei Fehlern

Der Rückweg stellt die Daten aus der Sicherung von Abschnitt 1 und die alte Version wieder her. Was nach dieser Sicherung eingegeben wurde, geht verloren. Geh den Rückweg deshalb gleich, nicht erst nach Tagen.

1. Die Daten von vor dem Update zurückspielen. Hakerl bleibt danach angehalten:

   ```bash
   cd /opt/hakerl && ./scripts/restore.sh "$(ls -t /var/backups/hakerl-vor-update/hakerl-*.tar.gz | head -n 1)" --yes --no-start
   ```

2. Die alte Version auschecken, bauen und starten:

   ```bash
   cd /opt/hakerl && git checkout "$(cat /var/backups/hakerl-vor-update/version)" && docker compose up -d --build --wait
   ```

3. Prüfen wie im Abschnitt „Prüfen“ unten.

Hakerl läuft danach in der alten Version, und das Repo steht auf deren Stand. Für den nächsten Versuch beginnt das Update wieder bei Abschnitt 1. Abschnitt 2, Schritt 1 merkt sich dann wieder die laufende Version und wechselt von selbst zurück auf den Hauptzweig.

## Installationen von vor Version 1.0.0

Wer Hakerl vor der Version 1.0.0 installiert hat, geht beim ersten Update in dieser Reihenfolge vor. `scripts/backup.sh` gibt es erst ab 1.0.0; deshalb kommt die neue Version zuerst. Bis zum Wechsel in Abschnitt 3 läuft die alte Version unverändert weiter.

1. Die laufende Version merken und die neue holen: Abschnitt 2, Schritt 1.

2. Die Sicherung anlegen: Abschnitt 1.

3. `APP_SECRET` nachtragen. Ohne diesen Wert lassen sich weder der KI-Schlüssel speichern noch die Zwei-Faktor-Anmeldung einrichten:

   ```bash
   cd /opt/hakerl && (grep -q "^APP_SECRET=" .env || echo "APP_SECRET=" >> .env) && sed -i "s|^APP_SECRET=$|APP_SECRET=$(openssl rand -hex 32)|" .env
   ```

   Ein Wert, der schon gesetzt ist, bleibt dabei unverändert. Ändere ihn nie: Sonst sind der gespeicherte KI-Schlüssel und die Zwei-Faktor-Anmeldung nicht mehr lesbar.

4. Weiter mit Abschnitt 2, Schritt 2, bis zum Ende von Abschnitt 4. Der Rückweg (Abschnitt 5) gilt auch hier.

`PUBLIC_MODE` ist neu. Der Wert fehlt in einer alten `.env`; dann gilt `false`, und alles bleibt wie bisher. Auf `true` gehört er erst, wenn Hakerl aus dem Internet erreichbar wird. Der Weg dorthin steht in `docs/BETRIEB-INTERNET.md`.

## Von 1.18.2 auf 1.19.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Es gibt keine Migration, und `.env` braucht keinen neuen Eintrag.

- Ist unter „System“ ein Mailserver eingerichtet, bekommen neue Benutzer ihre Zugangsdaten ab jetzt von selbst per E-Mail.
- Für die Anmeldung mit Face ID, Fingerabdruck oder Windows Hello muss unter „System“ → „Adresse der App“ die Adresse mit `https` stehen, unter der alle Hakerl öffnen. Fehlt sie, trägt sie ein Admin unter „Einstellungen“ → „Sicherheit“ mit „Diese Adresse eintragen“ ein.

## Von 1.18.1 auf 1.18.2

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Es gibt keine Migration, und `.env` braucht keinen neuen Eintrag.

## Von 1.18.0 auf 1.18.1

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Es gibt keine Migration, und `.env` braucht keinen neuen Eintrag. Hakerl am iPhone danach einmal ganz schließen und neu öffnen.

## Von 1.17.1 auf 1.18.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt eine Migration. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migration angewendet ist:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name = '"'"'20261228080000_theme_blur'"'"' and finished_at is not null"'
   ```

   Die Antwort ist `1`.

## Von 1.17.0 auf 1.17.1

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Es gibt keine Migration, und `.env` braucht keinen neuen Eintrag. Hakerl am iPhone danach einmal ganz schließen und neu öffnen.

## Von 1.16.0 auf 1.17.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt eine Migration. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migration angewendet ist:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name = '"'"'20261227080000_client_key'"'"' and finished_at is not null"'
   ```

   Die Antwort ist `1`.

## Von 1.15.0 auf 1.16.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt drei Migrationen. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migrationen angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name in ('"'"'20261226080000_day_schedule'"'"', '"'"'20261226090000_external_calendars'"'"', '"'"'20261226100000_passkeys'"'"') and finished_at is not null"'
   ```

   Die Antwort ist `3`.

## Von 1.14.0 auf 1.15.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt zwei Migrationen. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migrationen angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name in ('"'"'20261225080000_approvals'"'"', '"'"'20261225090000_notes'"'"') and finished_at is not null"'
   ```

   Die Antwort ist `2`.

## Von 1.13.0 auf 1.14.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt drei Migrationen. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migrationen angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name in ('"'"'20261224080000_deadline'"'"', '"'"'20261224090000_time_rules'"'"', '"'"'20261224100000_week_mail'"'"') and finished_at is not null"'
   ```

   Die Antwort ist `3`.

2. Den Wochenbericht per E-Mail schaltet jeder für sich ein: „Einstellungen“ → „Benachrichtigungen“ → „E-Mail“. Dafür braucht Hakerl den E-Mail-Server und die öffentliche Adresse (`docs/INSTALL.md`).

## Von 1.12.0 auf 1.13.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Es gibt keine neue Migration, und `.env` braucht keinen neuen Eintrag.

## Von 1.11.x auf 1.12.0

Das geht in der App: „Einstellungen“ → „System“ → „Jetzt aktualisieren“. Von Hand gehen die Abschnitte 1 bis 4. Die Datenbank bekommt zwei Migrationen. `.env` braucht keinen neuen Eintrag.

1. Prüfen, dass die Migrationen angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name in ('"'"'20261223180000_backup_problem'"'"', '"'"'20261223200000_connection_check'"'"') and finished_at is not null"'
   ```

   Die Antwort ist `2`.

2. Einmal sichern. Danach zeigt „Einstellungen“ → „System“ die letzte Sicherung:

   ```bash
   cd /opt/hakerl && ./scripts/backup.sh
   ```

## Von 1.10.0 auf 1.11.0

Dieses Update geht zum letzten Mal von Hand, wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt eine Migration. `.env` braucht keinen neuen Eintrag.

1. Nach Abschnitt 3 prüfen, dass die Migration angewendet ist:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name = '"'"'20261223070000_ai_web_searches'"'"' and finished_at is not null"'
   ```

   Die Antwort ist `1`.

2. Den Update-Dienst einrichten:

   ```bash
   cd /opt/hakerl && ./scripts/setup-updater.sh
   ```

   Danach zeigt „Einstellungen“ → „System“ den Stand, und das nächste Update geht mit einem Knopf.

3. Die Websuche der KI ist aus. Wie du sie einschaltest, steht in `docs/INSTALL.md`, Abschnitt 6.

4. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1.

## Von 1.9.0 auf 1.10.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt sechs Migrationen. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle sechs angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select count(*) from _prisma_migrations where migration_name >= '"'"'20261219'"'"' and migration_name < '"'"'20261223070000'"'"' and finished_at is not null"'
   ```

   Die Antwort ist `6`.

2. `.env` braucht keinen neuen Eintrag. Anmeldung mit Microsoft, E-Mail an Aufgabe und Browser-Erweiterung sind erst da, wenn du sie einrichtest: `docs/ANBINDUNGEN.md`.

3. Das sehen die Benutzer sofort:
   - Abgehaktes steht in Listen unten. Das Update räumt bestehende Listen einmal auf.
   - „Eingang“ heißt „Meine Aufgaben“. Links, Tokens und Kurzbefehle gelten weiter.
   - Hinter den Seiten liegt ein ruhiges Bild. Unter „Einstellungen“ → „Darstellung“ wählt jeder ein anderes oder „Ohne Bild“.

4. Die zwei neuen KI-Funktionen „Aufgaben ergänzen“ und „Stand“ zählen zum gleichen Budget. Modell und Preis je Funktion stehen unter „Einstellungen“ → „KI“.

5. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1.

## Von 1.8.x auf 1.9.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Es gilt für 1.8.0 und 1.8.1. Die Datenbank bekommt fünf Migrationen: `task_event_via`, `project_buttons`, `project_rules`, `rule_runs` und `project_forms`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle fünf angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261217100000_task_event_via'"'"', '"'"'20261217110000_project_buttons'"'"', '"'"'20261217120000_project_rules'"'"', '"'"'20261218120000_rule_runs'"'"', '"'"'20261218150000_project_forms'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen fünf Zeilen da.

2. `.env` braucht keinen neuen Eintrag, und am Server ist nichts weiter zu tun. Regeln laufen über die vorhandene Warteschlange in der Datenbank.

3. Neu für die Benutzer: Buttons, Regeln „Wenn … dann …“ und ein Formular je Projekt, alles in den Einstellungen des Projekts. Die Adresse eines Formulars (`https://…/forms/…`) ist zum Weitergeben an Kollegen gedacht; ausfüllen kann sie nur, wer in Hakerl angemeldet ist. Skripte mit Zugriffstoken finden die neuen Felder und Endpunkte in `docs/API.md`, „Mit Version 1.9.0 kamen dazu“.

4. Projektvorlagen von 1.8.x bleiben gültig. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1. Die neuen Tabellen lassen sich nicht einzeln zurücknehmen.

## Von 1.7.0 auf 1.8.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt fünf Migrationen: `task_watchers`, `task_time`, `project_fields`, `field_grouping` und `task_placements`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle fünf angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261202090000_task_watchers'"'"', '"'"'20261202100000_task_time'"'"', '"'"'20261202110000_project_fields'"'"', '"'"'20261202120000_field_grouping'"'"', '"'"'20261202130000_task_placements'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen fünf Zeilen da.

2. `.env` braucht keinen neuen Eintrag, und am Server ist nichts weiter zu tun.

3. Neu für die Benutzer: Beobachten, Zeit, eigene Felder und Aufgaben in mehreren Projekten. Wer eine Aufgabe nur über ein weiteres Projekt sieht, sieht weder ihr eigenes Projekt noch dessen Felder. Skripte mit Zugriffstoken bekommen neue Felder in den Antworten (`docs/API.md`, „Felder seit Version 1.7.0“).

4. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1. Die neuen Tabellen lassen sich nicht einzeln zurücknehmen.

## Von 1.6.0 auf 1.7.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt drei Migrationen: `column_wip_limit`, `project_color` und `attachment_cover`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle drei angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261201090000_column_wip_limit'"'"', '"'"'20261201100000_project_color'"'"', '"'"'20261201110000_attachment_cover'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen drei Zeilen da.

2. `.env` braucht keinen neuen Eintrag, und am Server ist nichts weiter zu tun.

3. Teilen am Android-Handy: Wer Hakerl am Handy schon als App installiert hat, sieht „Hakerl“ im Menü „Teilen“ erst, wenn Chrome das neue Manifest gelesen hat. Das geschieht von selbst, kann aber einen Tag dauern. Schneller geht es, wenn man die App vom Startbildschirm entfernt und neu installiert. Wie das Teilen und der Kurzbefehl am iPhone gehen, steht in `docs/HANDY.md`; diese Anleitung bekommen die Benutzer.

4. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1. Die neuen Spalten und die kleinen Dateien lassen sich nicht einzeln zurücknehmen.

## Von 1.5.0 auf 1.6.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt sieben Migrationen: `audit_events`, `api_tokens`, `calendar_feeds`, `webhooks`, `task_due_quiet`, `account_references` und `single_key_shortcuts`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle sieben angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261130120000_audit_events'"'"', '"'"'20261130130000_api_tokens'"'"', '"'"'20261130140000_calendar_feeds'"'"', '"'"'20261130150000_webhooks'"'"', '"'"'20261130160000_task_due_quiet'"'"', '"'"'20261130170000_account_references'"'"', '"'"'20261130180000_single_key_shortcuts'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen sieben Zeilen da.

2. `.env` braucht keinen neuen Eintrag. Webhooks sind aus, bis ein Admin sie unter „Einstellungen“ → „System“ erlaubt.

3. Steht ein eigener nginx vor Hakerl (`docs/BETRIEB-INTERNET.md`, Variante B), beide Blöcke `location /api/calendar/` aus `deploy/nginx/hakerl.conf` übernehmen (im Server für Port 443 und im Server für Port 80), damit die geheimen Adressen der Kalender-Abos nicht im Zugriffsprotokoll landen. Danach:

   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

4. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1: Die neuen Tabellen und die leeren Verweise auf Ersteller und Verfasser lassen sich nicht einzeln zurücknehmen.

Nach dem Update ist das Protokoll leer; es beginnt mit dem Update. Felder haben eine dunklere Linie (3:1), und „Kürzel mit einer Taste“ ist für alle an.

## Von 1.4.0 auf 1.5.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt drei Migrationen: `saved_filters_favorites`, `templates` und `task_events`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle drei angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261130090000_saved_filters_favorites'"'"', '"'"'20261130100000_templates'"'"', '"'"'20261130110000_task_events'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen drei Zeilen da.

2. `.env` braucht keinen neuen Eintrag.

3. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1: Die neuen Tabellen lassen sich nicht einzeln zurücknehmen.

Nach dem Update hat niemand gespeicherte Filter, Favoriten oder Vorlagen; der Verlauf jeder Aufgabe beginnt mit dem Update. Ältere Änderungen stehen nicht im Verlauf. Die Beispieldaten (`pnpm seed`) legen die Projektvorlage „Neuer Kunde“ nur zusammen mit dem Beispielprojekt „Kunden-Onboarding“ an; gibt es das Projekt schon, kommt auch die Vorlage nicht dazu.

## Von 1.3.0 auf 1.4.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt vier Migrationen: `start_date`, `progress`, `milestones` und `task_relations`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle vier angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261130050000_start_date'"'"', '"'"'20261130060000_progress'"'"', '"'"'20261130070000_milestones'"'"', '"'"'20261130080000_task_relations'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen vier Zeilen da.

2. `.env` braucht keinen neuen Eintrag.

3. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1: Die neuen Werte der Datenbank lassen sich nicht einzeln zurücknehmen.

Nach dem Update hat keine Aufgabe einen Start, einen Fortschritt von Hand, ein Merkmal „Meilenstein“ oder eine Abhängigkeit; alles bleibt, wie es war. Aufgaben, die die KI früher mit dem Label „Meilenstein“ angelegt hat, behalten dieses Label.

## Von 1.2.0 auf 1.3.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Die Datenbank bekommt vier Migrationen: `notification_channels`, `push`, `teams_channel` und `subprojects`. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle vier angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name in ('"'"'20261129230000_notification_channels'"'"', '"'"'20261130000000_push'"'"', '"'"'20261130010000_teams_channel'"'"', '"'"'20261130030000_subprojects'"'"') and finished_at is not null order by 1"'
   ```

   Es stehen vier Zeilen da.

2. `.env` braucht keinen neuen Eintrag. `DELIVERY_STUB` aus `.env.example` ist nur für die Entwicklung; im Betrieb startet die API damit nicht.

3. Eigener Reverse-Proxy vor Hakerl: Er muss die Echtzeit-Verbindung unter `/api/live` durchlassen. Die Beispiele in `docs/BETRIEB-INTERNET.md` und `docs/BETRIEB-WIREGUARD.md` tun das; die Prüfung steht in `docs/BETRIEB-INTERNET.md` unter „Prüfen“.

4. E-Mail, Push und Teams sind nach dem Update aus. Einrichten: `docs/INSTALL.md`, Abschnitt 7. Bisherige Schalter für die Glocke bleiben; Push übernimmt sie, E-Mail ist für alle zuerst aus.

5. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1: Die neuen Werte der Datenbank lassen sich nicht einzeln zurücknehmen.

Alle Projekte stehen nach dem Update ganz oben, wie bisher. Unterprojekte legt jeder Besitzer selbst in den Einstellungen seines Projekts fest.

## Von 1.1.0 auf 1.2.0

Das Update geht wie oben beschrieben, Abschnitt 1 bis 4. Neu ist nur, dass die Datenbank fünf Migrationen bekommt. Sie laufen beim Start der API von selbst und brauchen auf kleinen Installationen wenige Sekunden.

1. Nach Abschnitt 3 prüfen, dass alle fünf angewendet sind:

   ```bash
   cd /opt/hakerl && docker compose logs api | grep -E "Applying migration .20261129"
   ```

   Es stehen fünf Zeilen da: `effects_and_work_settings`, `shred_and_risk`, `tasks_from_text_and_image`, `merge` und `handover`. Wurde die API danach schon einmal neu gestartet, steht dort nichts mehr; dann zeigt dieser Befehl den Stand:

   ```bash
   cd /opt/hakerl && docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select migration_name from _prisma_migrations where migration_name like '"'"'20261129%'"'"' and finished_at is not null order by 1"'
   ```

2. Der Rückweg (Abschnitt 5) braucht die Sicherung aus Abschnitt 1: Die neuen Werte der Datenbank lassen sich nicht einzeln zurücknehmen.

Die neuen Einstellungen haben Vorgaben: Effekte und Töne sind an, der Feierabend-Hinweis ist aus, der Tonfall ist „Sachlich und professionell“. Bilder an die KI und die Spracheingabe sind aus, bis ein Admin sie erlaubt.

## Betriebssystem und Docker aktualisieren

Hakerl bringt Updates für Debian und Docker nicht selbst mit. Einmal im Monat:

1. Pakete aktualisieren:

   ```bash
   apt-get update && apt-get dist-upgrade -y
   ```

2. Wenn ein neuer Kernel gekommen ist, neu starten. Hakerl startet danach von selbst:

   ```bash
   [ -f /var/run/reboot-required ] && reboot
   ```

Automatische Sicherheitsupdates richtet `docs/BETRIEB-INTERNET.md` im Abschnitt „Härtung“ ein.

## Prüfen

- Alle drei Dienste sind gesund:

  ```bash
  cd /opt/hakerl && docker compose ps --format "{{.Service}}: {{.Status}}"
  ```

  Bei `db`, `api` und `web` steht `(healthy)`.

- Hakerl antwortet. Der Befehl fragt die API im Container; er hängt nicht davon ab, an welche Adresse und welchen Port Hakerl gebunden ist:

  ```bash
  cd /opt/hakerl && docker compose exec api wget -qO- http://127.0.0.1:3000/api/health
  ```

  Die Antwort ist `{"status":"ok","checks":{"database":"ok"}}`.

- Die installierte Version:

  ```bash
  git -C /opt/hakerl describe --tags --always
  ```

- Die API hat die Datenbank ohne Fehler auf den neuen Stand gebracht:

  ```bash
  cd /opt/hakerl && docker compose logs api | grep -iE "migration|error" | tail -n 20
  ```

  Dort steht, welche Migrationen angewendet wurden, oder dass keine offen war. Zeilen mit `error` dürfen nicht vorkommen.

- Im Browser anmelden, ein Projekt öffnen, eine Aufgabe ändern.

## Fehlersuche

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| `fatal: Not possible to fast-forward` bei `git pull` | Am Server wurden Dateien des Repos geändert. `git status` zeigt sie. Eigene Einstellungen gehören nur in `.env`. Änderungen verwerfen: `git checkout -- .`, dann `git pull --ff-only` wiederholen. |
| `You are not currently on a branch` bei `git pull` | Nach einem Rückweg steht das Repo auf einer alten Version. `git checkout main`, dann `git pull --ff-only`. |
| `Permission denied (publickey)` bei `git pull` | Der Schlüssel des Servers ist bei GitHub nicht mehr eingetragen. Siehe `docs/INSTALL.md`, Abschnitt 3. |
| Der Bau bricht ab | Die alte Version läuft weiter; es ist nichts verloren. Ursache beheben (`docs/INSTALL.md`, Fehlersuche: Speicher, Netz), dann Abschnitt 3 wiederholen. |
| `no space left on device` | Die Platte ist voll. `docker image prune -f && docker builder prune -f` gibt Platz frei; `df -h` zeigt den Stand. |
| `api` bleibt nach dem Wechsel auf `unhealthy` | `docker compose logs --tail 100 api` zeigt den Grund. Scheitert eine Migration, den Rückweg gehen (Abschnitt 5) und den Fehler melden. |
| Hakerl startet im öffentlichen Modus nicht: `APP_SECRET` fehlt | `PUBLIC_MODE=true` braucht `APP_SECRET`. Nachtragen wie im Abschnitt „Installationen von vor Version 1.0.0“, Schritt 3, dann `docker compose up -d --wait`. |
| Nach dem Rückweg zeigt die Anmeldung Fehler | Der Browser hat noch die neue Oberfläche geladen. Seite neu laden. |
