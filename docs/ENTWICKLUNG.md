# Hakerl – Entwicklung

Diese Anleitung ist für alle, die am Code arbeiten. Für den Betrieb am Server ist `docs/INSTALL.md` da.

## Voraussetzungen

- Node.js 22.12 oder neuer. Docker und die CI verwenden Node.js 26.
- pnpm 10.28 oder neuer.
- PostgreSQL 16 oder neuer, erreichbar unter `localhost:5432`.
- Für `docker compose up`: Docker mit dem Compose-Plugin.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `apps/api` | NestJS-API mit Prisma. Alle Adressen liegen unter `/api`. |
| `apps/web` | Oberfläche mit React, Vite und Tailwind. |
| `packages/shared` | Gemeinsame Typen, Design-Tokens, Kontrastprüfung. |
| `e2e` | Oberflächentests mit Playwright. |
| `design` | Entwürfe und `tokens.json`. |
| `scripts` | Hilfsbefehle. |

## Erster Start

1. Abhängigkeiten installieren:

   ```bash
   pnpm install
   ```

2. Datenbank starten. Mit Docker:

   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```

   Ohne Docker, mit einem lokalen PostgreSQL (legt Benutzer und Datenbanken an):

   ```bash
   bash scripts/sandbox-setup.sh
   ```

3. Einstellungen anlegen und Tabellen erzeugen:

   ```bash
   cp .env.example .env
   pnpm --filter @hakerl/api db:deploy
   ```

4. API und Oberfläche starten:

   ```bash
   pnpm dev
   ```

   Die Oberfläche läuft unter `http://localhost:5173`. Sie leitet `/api` an die API auf Port 3000 weiter.

## Befehle

| Befehl | Wirkung |
| --- | --- |
| `pnpm dev` | API und Oberfläche lokal starten |
| `pnpm lint` | ESLint, Typprüfung, Formatprüfung, Prüfung der Token-Dateien |
| `pnpm test` | Unit- und API-Tests. Braucht PostgreSQL. |
| `pnpm test:e2e` | Alles bauen und Oberflächentests ausführen. Startet dazu API und Oberfläche und nutzt die Datenbank `hakerl_e2e`. Diese Datenbank wird vor jedem Lauf geleert und mit den Beispieldaten gefüllt. |
| `pnpm --filter @hakerl/api build && pnpm --filter @hakerl/api cli admin:create --email a@b.example --name "Name"` | Admin per Befehl anlegen |
| `pnpm build` | Produktions-Build |
| `pnpm seed` | Beispieldaten laden: die Konten `anna.kern@hakerl.example` (Admin), `max.steiner@hakerl.example`, `tom.berger@hakerl.example` mit dem Passwort `hakerl-beispiel-2026` und das Projekt „Kunden-Onboarding“ mit vier Spalten und acht Aufgaben |
| `pnpm format` | Code formatieren |
| `pnpm tokens` | Token-Dateien aus `design/tokens.json` neu erzeugen |
| `docker compose up -d --build` | Gesamtsystem starten |

Vor jedem Commit müssen `pnpm lint`, `pnpm test` und `pnpm build` grün sein.

## Tests

- `pnpm test` verwendet die Datenbank aus `TEST_DATABASE_URL`. Die Vorgabe ist `postgresql://hakerl:hakerl@localhost:5432/hakerl_test`.
- Der Name der Testdatenbank muss „test“ enthalten. Sonst bricht der Lauf ab.
- Jeder Test-Worker bekommt eine eigene Kopie der Datenbank. Tests in verschiedenen Dateien stören einander nicht.
- Die Oberflächentests prüfen alle zwölf Kombinationen aus Farbtemplate und Modus, am Desktop und am Handy. Die Bildschirmfotos liegen danach in `e2e/screenshots`.
- Oberflächentests gegen ein laufendes System:

  ```bash
  E2E_BASE_URL=http://localhost:8080 pnpm --filter @hakerl/e2e test
  ```

### Safari, iPhone und Firefox

- Dieselben Oberflächentests laufen auch in WebKit, der Technik von Safari, am Desktop und in der Größe eines iPhones, und in Firefox am Desktop. Der Browser kommt aus dem Docker-Abbild von Playwright, Hakerl läuft daneben mit eigener Datenbank:

  ```bash
  pnpm build && ./scripts/test-browser.sh webkit
  ./scripts/test-browser.sh firefox --workers=1
  ```

- Nach dem Browser stehen Optionen von Playwright, zum Beispiel eine Datei und ein Teil des Namens:

  ```bash
  ./scripts/test-browser.sh webkit board.spec.ts -g "dragged"
  ```

- Beide Browser zugleich überlasten einen Rechner mit vier Kernen. Dann scheitern Tests ohne Grund. Einen roten Test immer einzeln wiederholen.
- In der CI startet der Ablauf „Andere Browser“ dieselben Tests auf Knopfdruck. Er läuft nicht bei jeder Änderung, weil er sehr viel länger braucht als die CI.
- In Firefox prüft axe nicht mit: Die Seite stürzt im Firefox von Playwright ab, sobald axe und der Testlauf zugleich auf ihr arbeiten. Ohne axe laufen dieselben Schritte durch. Die Barrierefreiheit prüfen Chromium und WebKit.
- Texte vieler Elemente liest ein Test mit `textsOf` (`e2e/support/texts.ts`), nicht mit `allInnerTexts` oder `allTextContents`: Daran stürzt auf einigen Seiten der Firefox von Playwright ab. Offline prüfen Chromium und WebKit; Playwright kann den Dienst im Hintergrund in Firefox nicht vom Netz trennen.
- WebKit unter Linux ist nicht ganz Safari. Was nur ein echtes iPhone zeigt, steht in `docs/HANDY.md`.

## Messlauf mit großen Mengen

Der Messlauf füllt eine eigene Datenbank mit 20 Personen, 200 Projekten und 20 000 Aufgaben. Danach misst er die Anfragen der wichtigsten Seiten, zuerst einzeln, dann mit 20 Personen zugleich. Der Rechner soll sonst nichts tun.

```bash
pnpm build && node apps/api/scripts/load-test.mjs
node apps/api/scripts/load-test.mjs --keep
```

Der zweite Befehl misst noch einmal, ohne neu zu füllen. Der Name der Datenbank muss auf `_load` enden; ihr Inhalt wird gelöscht. Ziel: 95 von 100 Anfragen brauchen unter 500 ms.

Ergebnis vom 23.12.2026, vier Kerne, jede Person öffnet alle 2 bis 4 Sekunden eine Seite: 95 von 100 Anfragen brauchten höchstens 230 ms. Allein gemessen:

| Anfrage | Dauer |
| --- | --- |
| Suche nach einem häufigen Wort | 340 ms |
| Board mit 1000 Aufgaben | 126 ms |
| Matrix | 93 ms |
| Mein Tag | 80 ms |

Der erste Lauf lag weit darüber. Drei Dinge haben geholfen: Die Suche fragt Titel, Beschreibung und Kommentare getrennt ab, „Mein Tag“ und die Zähler laden nur, was sie zeigen, und PostgreSQL übersetzt die Abfragen nicht mehr vorab (`jit=off`), weil das länger dauerte als die Abfragen selbst.

Im Browser gemessen am 23.12.2026 (Chromium, vier Kerne, Fenster 1280 × 800), ein Projekt mit vielen offenen Aufgaben:

| Schritt | 500 Aufgaben | 1000 Aufgaben |
| --- | --- | --- |
| Board öffnen, ganz neu geladen | 1,6 s | 2,5 s |
| Liste öffnen, ganz neu geladen | 1,9 s | 4,7 s |
| Aufgabe aus dem Board öffnen | 0,7 s | 1,0 s |
| Rollen im Board, ein Bild im Schnitt | 31 ms | 36 ms |

Vorher dauerte das Öffnen einer Aufgabe bei 1000 Karten 4,0 s, ein Bild beim Rollen 227 ms. Drei Regeln halten das so:

- Die Seite hinter einer offenen Aufgabe wird nicht neu gezeichnet (`layout/kept-page.tsx`).
- Der Inhalt einer Karte oder Zeile wird nur neu gezeichnet, wenn sich darin etwas ändert (`tasks/still.ts`).
- Ab 60 Einträgen in einer Liste lässt der Browser aus, was nicht zu sehen ist (`content-visibility` in `styles/index.css`).

## Farben und Tokens

- `design/tokens.json` ist die einzige Quelle für Farben.
- Nach einer Änderung dort:

  ```bash
  pnpm tokens
  ```

- Das erzeugt `apps/web/src/styles/tokens.css` und `packages/shared/src/design-tokens.generated.ts`. Beide Dateien werden eingecheckt. `pnpm lint` schlägt fehl, wenn sie veraltet sind.
- Komponenten enthalten keinen festen Farbwert. Ein Test prüft das.
- Ein neues Farbtemplate ist ein weiterer Eintrag in `tokens.json`. Dazu kommt der Name in `apps/web/src/i18n/locales/de.json` und `en.json`.

## Datenbank ändern

1. `apps/api/prisma/schema.prisma` anpassen.
2. Migration erzeugen:

   ```bash
   pnpm --filter @hakerl/api db:migrate --name kurzer-name
   ```

3. Die neue Datei unter `apps/api/prisma/migrations` einchecken.

Beim Start des Containers `api` werden offene Migrationen von selbst angewendet.

Verlangt Prisma eine Rückfrage (zum Beispiel bei einer neuen eindeutigen Spalte) und läuft der Befehl ohne Terminal, bricht er ab. Dann die Migration aus dem Unterschied erzeugen und anwenden, im Ordner `apps/api`:

```bash
mkdir -p prisma/migrations/$(date -u +%Y%m%d%H%M%S)_kurzer_name
pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/*_kurzer_name/migration.sql
pnpm exec prisma migrate deploy
```

## Hintergrunddienst

- Wiederkehrende Arbeit läuft über die Warteschlange pg-boss in PostgreSQL (Schema `pgboss`). Der Dienst steht in `apps/api/src/queue`.
- Ein Modul meldet seine Arbeit in `onModuleInit` mit `QueueService.every({ name, cron, expireInSeconds, run })` an. Der Zeitplan gilt in UTC.
- Nur der Serverprozess (`pnpm dev`, `node dist/main.js`) startet die Warteschlange. `pnpm cli`, `pnpm seed` und die Tests tun das nicht.
- Tests rufen die Arbeit direkt auf, zum Beispiel `TrashService.purgeExpired()`. Der Test `apps/api/test/queue.spec.ts` prüft die Warteschlange selbst.
- Aufträge und Zeitpläne ansehen:

```bash
psql "$DATABASE_URL" -c "select name, cron from pgboss.schedule" -c "select name, state, completed_on from pgboss.job order by created_on desc limit 10"
```

## Anhänge

- Lokal liegen hochgeladene Dateien in `apps/api/data/attachments`. Der Ordner steht in `.gitignore`. Ein anderer Ort lässt sich mit `ATTACHMENTS_DIR` setzen.
- Im Gesamtsystem liegen sie im Volume `attachments`.
- Die Größengrenze kommt aus `ATTACHMENT_MAX_MB` (Vorgabe 25). Die erlaubten Dateitypen stehen in `packages/shared/src/attachments.ts`.
- Ein Upload schickt die Datei selbst als Inhalt der Anfrage. Beispiel mit einer angemeldeten Sitzung in `cookies.txt`:

```bash
curl -b cookies.txt -H "x-hakerl-request: 1" -H "Content-Type: application/octet-stream" \
  --data-binary @Angebot.pdf "http://localhost:3000/api/tasks/<Aufgaben-ID>/attachments?name=Angebot.pdf"
```

## Gesamtsystem mit Docker

```bash
cp .env.example .env && sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|; s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -hex 32)|" .env && chmod 600 .env
docker compose up -d --build --wait
curl http://localhost:8080/api/health
```

Stoppen und Daten löschen:

```bash
docker compose down -v
```

## Den Update-Dienst probieren (I10)

`scripts/updater.sh` lässt sich ohne echten Server ausprobieren, denn es arbeitet nur mit dem Klon, in dem es liegt:

1. Einen eigenen Ursprung anlegen (`git clone --bare`), davon einen Klon als „Server“ und einen zum Entwickeln.
2. Im „Server“ `.env` anlegen, mit Compose starten, `./scripts/updater.sh check` ausführen.
3. Im anderen Klon eine Version mit Datum in `CHANGELOG.md` und derselben Nummer in `package.json` eintragen und nach `main` des Ursprungs schieben.
4. Im „Server“ `./scripts/updater.sh update` ausführen.

`HAKERL_UPDATE_BACKUPS` und `HAKERL_SYSTEMD_DIR` lenken Sicherungen und Dienst-Dateien in eigene Ordner. Nach jeder Änderung am Skript vier Fälle durchspielen: eine gute Version, eine, die nicht startet (Daten kommen zurück), eine, die sich nicht bauen lässt, und eine geänderte Datei am „Server“.
