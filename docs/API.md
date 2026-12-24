# Hakerl – Schnittstelle für Skripte

Mit einem Zugriffstoken liest und ändert ein Skript Aufgaben und Projekte in deinem Namen. Das Token ersetzt die Anmeldung im Browser. Es öffnet weniger als eine Sitzung: nie dein Konto, nie deine Einstellungen und nie die Verwaltung (F5).

## Token anlegen

1. Im Browser: **Einstellungen → Sicherheit → Zugriffstokens → „Token anlegen“**.
2. Einen Namen eingeben, zum Beispiel „Auswertung“.
3. Den Zugriff wählen: „Lesen und schreiben“ oder „Nur lesen“.
4. Wählen, wie lange das Token gilt: 30, 90, 180 oder 365 Tage. Vorgabe sind 90 Tage.
5. Das eigene Passwort eingeben und, wenn die Zwei-Faktor-Anmeldung eingerichtet ist, den Code aus der App.
6. „Anlegen“. Hakerl zeigt das Token genau einmal. Sofort kopieren und sicher aufbewahren, wie ein Passwort.

Ein Token sieht so aus: `hakerl_pat_` und 43 Zeichen. In der Liste steht danach nur noch sein Name mit den letzten vier Zeichen. Dort steht auch, wann es zuletzt benutzt wurde und wann es abläuft, und dort lässt es sich widerrufen.

## Aufrufen

Jeder Aufruf schickt das Token in der Kopfzeile `Authorization`. Ein Cookie und die Kopfzeile gegen CSRF braucht ein Skript nicht. Daten gehen als JSON hin und zurück.

Zuerst Adresse und Token in die Umgebung legen, damit das Token nicht in der Befehlszeile steht:

```bash
export HAKERL=https://hakerl.example.com
read -rs HAKERL_TOKEN && export HAKERL_TOKEN
```

Wer bin ich:

```bash
curl -s -H "Authorization: Bearer $HAKERL_TOKEN" "$HAKERL/api/auth/me"
```

Alle Projekte, die ich sehe:

```bash
curl -s -H "Authorization: Bearer $HAKERL_TOKEN" "$HAKERL/api/projects"
```

Was heute fällig ist (andere Ansichten: `planned`, `important`, `assigned`, `overdue`):

```bash
curl -s -H "Authorization: Bearer $HAKERL_TOKEN" "$HAKERL/api/views/today"
```

Eine Aufgabe in einem Projekt anlegen, fällig am 15. Dezember 2026 um 9 Uhr. Die Kennung des Projekts steht in der Antwort auf `/api/projects` im Feld `id`:

```bash
curl -s -X POST \
  -H "Authorization: Bearer $HAKERL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Angebot schicken","due":{"date":"2026-12-15","time":"09:00"}}' \
  "$HAKERL/api/projects/PROJEKT-ID/tasks"
```

Eine Aufgabe als erledigt markieren:

```bash
curl -s -X PATCH \
  -H "Authorization: Bearer $HAKERL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"done":true}' \
  "$HAKERL/api/tasks/AUFGABEN-ID"
```

Suchen:

```bash
curl -s -G -H "Authorization: Bearer $HAKERL_TOKEN" --data-urlencode "q=Angebot" "$HAKERL/api/search"
```

Etwas in den eigenen Eingang legen (in der Oberfläche: „Meine Aufgaben“), wie es der Kurzbefehl am iPhone tut (H3, `docs/HANDY.md`). Erlaubt sind `title`, `text` und `url`; mindestens eines darf nicht leer sein. Daraus wird genau eine Aufgabe im Eingang. Mit `"parse": true` liest Hakerl im Titel Tag, Uhrzeit und Priorität, nie ein Projekt oder eine Person:

```bash
curl -s -X POST -H "Authorization: Bearer $HAKERL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"morgen 9 Uhr Zahnarzt","parse":true}' \
  "$HAKERL/api/inbox/tasks"
```

### Felder seit Version 1.7.0

Antworten bekommen manchmal neue Felder; ein Skript übergeht Felder, die es nicht kennt. Mit Version 1.7.0 kamen dazu:

| Feld | Wo | Bedeutung |
| --- | --- | --- |
| `limit` | jede Spalte (`columns` in `GET /api/projects/:id/board`) | Höchstzahl offener Karten von 1 bis 99, oder `null` für keine (C13). Setzen mit `PATCH /api/columns/:id` und `{"limit":5}`, entfernen mit `{"limit":null}`. Sie ist ein Hinweis; nichts lehnt eine Karte ab. |
| `color` | jedes Projekt | `blau`, `gruen`, `bernstein`, `violett` oder `null` (C15). Setzen mit `PATCH /api/projects/:id`. |
| `cover` | jede Aufgabe in Board, Ansichten und Suche | `{"id":"…"}`, die Kennung des Anhangs, der das Titelbild ist, oder `null` (C15). Das kleine Bild liefert `GET /api/attachments/:id/cover`. |
| `projectColor` | Aufgaben in Ansichten über mehrere Projekte | Die Farbe ihres Projekts, wie `color`. |

Mit Version 1.8.0 kamen dazu:

| Feld | Wo | Bedeutung |
| --- | --- | --- |
| `watching`, `watchers` | `GET /api/tasks/:id` | Ob du die Aufgabe beobachtest und wer sie beobachtet (D7). Umschalten mit `PUT` und `DELETE /api/tasks/:id/watch`. |
| `estimateMinutes`, `loggedMinutes` | jede Aufgabe | Schätzung in Minuten oder `null`, Summe der erfassten Minuten (A16). Die Schätzung setzt `PATCH /api/tasks/:id`; Einträge kommen mit `POST /api/tasks/:id/time` und `{"minutes":90,"day":"2026-12-02","note":"…"}`. |
| `fields` | jede Aufgabe | Werte eigener Felder (A15) nach der Kennung des Felds: Text, Zahl, Kennung eines Werts der Auswahl oder Tag. Nur Felder der Projekte, die du siehst. Die Felder selbst liefert `GET /api/projects/:id/fields`. Setzen mit `PATCH /api/tasks/:id` und `{"fields":{"<Kennung>":"Wert"}}`, entfernen mit `null`. |
| `alsoIn` | jede Aufgabe | Die weiteren Projekte, in denen sie steht (A17), mit `id`, `name`, `color`; nur solche, die du siehst. Hinzufügen mit `POST /api/tasks/:id/projects` und `{"projectId":"…","columnId":"…"}`, herausnehmen mit `DELETE /api/tasks/:id/projects/:projectId`. |
| `homeRole` | `GET /api/tasks/:id` | Deine Rolle im eigenen Projekt der Aufgabe, nur wenn sie von `role` abweicht; `null` heißt: Du siehst die Aufgabe nur über ein weiteres Projekt; dann nennen `projectId`, `columnId`, `position` und `customer` überall dieses Projekt, auch in der Antwort von `POST /api/tasks/bulk`. Papierkorb, Verschieben, Archivieren, Wiederöffnen aus dem Archiv und Zusammenführen als Quelle brauchen im eigenen Projekt „Bearbeiten“, sonst kommt 403 mit `NEEDS_HOME_PROJECT`. |
| `filter.fields` | gespeicherte Filter eines Projekts | Bedingungen auf eigene Felder: `"set"`, `"none"` oder eine Liste von Werten einer Auswahl. `grouping` kann `field:<Kennung>` sein. |

Mit Version 1.9.0 kamen dazu (Automatisieren):

| Feld | Wo | Bedeutung |
| --- | --- | --- |
| `via` | jeder Eintrag in `GET /api/tasks/:id/history` | `null` für eine Änderung von Hand, sonst `{"kind":"BUTTON","name":"…"}`, mit `kind` gleich `BUTTON`, `RULE` oder `FORM`. `name` ist der Name von damals; `null`, wenn du das Projekt von Button, Regel oder Formular nicht siehst. |
| Buttons | `GET` und `POST /api/projects/:id/buttons` | Bis zu 10 je Projekt, jeder mit `name` und 1 bis 5 `steps`. `POST` antwortet mit allen Buttons des Projekts. Ändern mit `PATCH /api/buttons/:id`, ordnen mit `PUT /api/projects/:id/buttons/order` und `{"ids":[…]}` (jeder Button genau einmal). |
| Drücken | `POST /api/tasks/:id/buttons/:buttonId/run` | Antwortet mit 200 und `task`, `results` (je Schritt `kind` und `skipped`, der Grund oder `null`) und `undo`. `undo` schickst du unverändert an `POST /api/tasks/:id/buttons/undo`, um zurückzunehmen, was die Schritte geändert haben. `undo` ist `null`, wenn sich nichts geändert hat. |
| Regeln | `GET` und `POST /api/projects/:id/rules` | Bis zu 20 je Projekt, jede mit `name`, `trigger`, 1 bis 3 `actions`, `enabled` und `lastError` (`kind`, `reason`, `at` oder `null`). `POST` antwortet mit allen Regeln des Projekts. Ändern, auch ein- und ausschalten, mit `PATCH /api/rules/:id` und zum Beispiel `{"enabled":false}`. |
| Formular | `GET` und `PUT /api/projects/:id/form` | `PUT` schickt das ganze Formular: `enabled`, `title`, `intro`, `askDescription`, `askDue`, `assigneeId`, `columnId`, `labelIds`. Die Antwort nennt `token`, den geheimen Teil der Adresse `/forms/<token>`. `POST /api/projects/:id/form/new-address` erneuert ihn. Ausfüllen geht nur im Browser, nicht mit einem Token. |
| `buttons`, `rules` | jedes Projekt im JSON-Export (`GET /api/export`, `GET /api/projects/:id/export`) | Mit Namen statt Kennungen: `person`, `label` und `column` sind Namen; was es nicht mehr gibt, ist `null`; „irgendjemand zugewiesen“ ist `"anybody": true`. |

Eine Aktion (`steps` eines Buttons, `actions` einer Regel) ist eine dieser Formen:

| `kind` | weitere Felder |
| --- | --- |
| `ASSIGN` | `userId`: Person mit Zugriff auf das Projekt; die anderen Zuständigen bleiben. |
| `ADD_LABEL`, `REMOVE_LABEL` | `labelId` |
| `SET_PRIORITY` | `priority`: `NONE`, `LOW`, `MEDIUM`, `HIGH` |
| `MOVE_TO_COLUMN` | `columnId`: Spalte des Projekts, dem Button oder Regel gehören. |
| `SET_DUE` | `days`: 0 bis 365 Tage nach heute, ohne Uhrzeit. |
| `CHECK_OFF` | keine |
| `COMMENT` | `body`: 1 bis 2000 Zeichen. |

Der Auslöser einer Regel (`trigger`) ist `{"kind":"TASK_CREATED"}`, `{"kind":"LABEL_ADDED","labelId":"…"}`, `{"kind":"ASSIGNED","userId":"…"}` (mit `null` für irgendjemand), `{"kind":"MOVED_TO_COLUMN","columnId":"…"}`, `{"kind":"CHECKED_OFF"}` oder `{"kind":"PRIORITY_SET","priority":"HIGH"}`. Nach der Zeit laufen `{"kind":"BEFORE_DATE","date":"DUE","days":3}` (`date` ist `DUE` oder `DEADLINE`, `days` 0 bis 30), `{"kind":"UNCHANGED","days":14,"columnId":null}` (`days` 1 bis 90) und `{"kind":"WEEKLY","weekday":1,"columnId":null}` (1 ist Montag, 7 ist Sonntag); `columnId` ist `null` für jede Spalte. Im Export steht dafür `"anyColumn": true`.

Einen Button anlegen, der abhakt und einen Kommentar schreibt:

```bash
curl -s -X POST -H "Authorization: Bearer $HAKERL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Erledigt melden","steps":[{"kind":"CHECK_OFF"},{"kind":"COMMENT","body":"Erledigt."}]}' \
  "$HAKERL/api/projects/PROJEKT-ID/buttons"
```

Neue Codes in Fehlern: `TOO_MANY_BUTTONS` und `TOO_MANY_RULES` (Grenze erreicht), `RULE_LOOP` (eine Aktion erfüllt den eigenen Auslöser), `FORM_DONE_COLUMN` (das Formular legt nichts in die Erledigt-Spalte) und `TOO_MANY_REQUESTS` (zu viele Anfragen über Formulare). Buttons, Regeln und Formular gibt es nicht im Eingang (`INBOX_FIXED`).

Mit Version 1.13.0 kamen dazu (Auswertung), alle nur zum Lesen:

| Adresse | Angaben | Antwort |
| --- | --- | --- |
| `GET /api/reports/time` | `from`, `to` (Tage, höchstens 366), `groupBy` (`customer`, `project`, `person`, `month`), wahlweise `customerId` (auch `none`), `projectId`, `userId` | Summe in Minuten, Zeilen, Auswahl für die Filter |
| `GET /api/reports/time/export` | wie oben ohne `groupBy` | CSV-Datei, eine Zeile je Eintrag |
| `GET /api/reports/customers` | – | Kunden mit offenen und überfälligen Aufgaben |
| `GET /api/reports/customers/:id` | – | Projekte, offene Aufgaben (höchstens 200) und Zeit eines Kunden |
| `GET /api/reports/workload` | – | je Person die Felder `overdue`, sechs Wochen (Montag), `later` und `none` |
| `GET /api/reports/workload/tasks` | `userId` (auch `none`), `cell` | die Aufgaben eines Feldes, höchstens 200 |
| `GET /api/reports/week` | `week` (ein Tag der Woche), `scope` (`all`, `mine`) | `from`, `to` und je Teil (`done`, `overdue`, `next`) `total` und höchstens 200 Aufgaben |

Mit Version 1.15.0 kamen dazu (Zusammenarbeit):

| Was | Adresse | Bedeutung |
| --- | --- | --- |
| Freigaben lesen | `GET /api/tasks/:id/approvals` | Alle Bitten der Aufgabe, neueste zuerst: `state` (`PENDING`, `GRANTED`, `REFUSED`, `WITHDRAWN`), `askedBy`, `decider`, `question`, `remark`, `askedAt`, `closedAt`. |
| Um Freigabe bitten | `POST /api/tasks/:id/approvals` | `deciderId` und wahlweise `question`. Jede Änderung antwortet mit allen Bitten der Aufgabe. |
| Entscheiden | `POST /api/approvals/:id/decision` | `decision` (`GRANTED`, `REFUSED`) und `remark`; bei `REFUSED` Pflicht. Nur die gefragte Person. |
| Zurückziehen | `POST /api/approvals/:id/withdraw` | Ohne Inhalt. |
| Was auf dich wartet | `GET /api/approvals/waiting` | Aufgaben, über die du entscheiden sollst, älteste zuerst. |
| `approval` | jede Aufgabe | Stand der neuesten Bitte, die nicht zurückgezogen wurde, oder `null`. |
| Notizen lesen | `GET /api/projects/:id/notes` | `id`, `title`, `excerpt` (Anfang des Textes), `updatedAt`, `updatedBy`, nach Titel. Den ganzen Text liefert `GET /api/notes/:id` mit `body` (Markdown), `version` und `tasks`. |
| Notiz anlegen | `POST /api/projects/:id/notes` | `title` und wahlweise `body`. |
| Notiz ändern | `PATCH /api/notes/:id` | `version`, von der du ausgehst, dazu `title` oder `body`. Hat jemand inzwischen gespeichert, kommt `409` mit `NOTE_CHANGED`, und nichts ist geändert. |
| Notiz löschen | `DELETE /api/notes/:id` | In den Papierkorb. `GET /api/projects/:id/notes/trash` listet ihn, `POST /api/notes/:id/restore` holt zurück. |
| Verknüpfen | `PUT` und `DELETE /api/notes/:id/tasks/:taskId` | Antwortet mit der Notiz. `GET /api/tasks/:id/notes` nennt die Notizen einer Aufgabe. |
| `notes` | `GET /api/search` | Höchstens 20 Notizen mit `title`, `projectName` und `snippet`. |

Neue Codes in Fehlern: `APPROVAL_PERSON` (die Person kann hier nicht entscheiden), `APPROVAL_OPEN` (es wartet schon eine Bitte), `APPROVAL_CLOSED` (schon entschieden oder zurückgezogen), `NOTE_CHANGED` (die Notiz ist inzwischen neuer), `TOO_MANY_NOTES` (200 je Projekt) und `TOO_MANY_LINKS` (50 Aufgaben je Notiz).

Mit Version 1.16.0 kam dazu (Stundenplan):

| Was | Adresse | Bedeutung |
| --- | --- | --- |
| `schedule` | `GET /api/my-day` | Die Aufgaben mit Uhrzeit: `taskId`, `start` (Minuten nach Mitternacht) und `minutes` (Dauer). |
| Auf eine Uhrzeit legen | `PUT /api/my-day/:taskId/time` | `start` und `minutes`, beide in Schritten von 15. Die Aufgabe muss in „Mein Tag“ stehen. |
| Uhrzeit entfernen | `DELETE /api/my-day/:taskId/time` | Ohne Inhalt. Die Aufgabe bleibt in „Mein Tag“. |

Mit Version 1.17.0 kam dazu (Offline):

- `POST /api/projects/:projectId/tasks` nimmt `clientKey` an, eine selbst vergebene UUID. Mit demselben Schlüssel noch einmal gesendet, entsteht keine zweite Aufgabe; die Antwort ist die erste. Liegt sie im Papierkorb oder ist sie nicht mehr sichtbar, kommt `409` mit dem Code `ALREADY_CREATED`. Damit darf ein Programm eine Anfrage ohne Antwort gefahrlos wiederholen.

## Regeln

- Das Token handelt als du, mit der Rolle „Mitglied“. Es sieht nur, was du siehst, und darf in einem Projekt nur, was deine Rolle dort erlaubt. Auch das Token eines Admins hat keine Rechte, die nur Admins haben; `GET /api/auth/me` zeigt deshalb die Rolle `MEMBER`.
- „Nur lesen“ erlaubt nur `GET`. Jeder Aufruf der KI zählt als Schreiben.
- Ein Token gilt nicht für: die Anmeldung und alles unter `/api/auth/` außer `GET /api/auth/me`, also Sitzungen, Passwort, Zwei-Faktor-Anmeldung und Tokens; das Profil und die Einstellungen der Benachrichtigungen; Push-Geräte; den Teams-Kanal eines Projekts; die eigene Adresse für Aufgaben per E-Mail; alles nur für Admins, auch die Einrichtung von Microsoft und Postfach; die Echtzeit-Verbindung.
- Höchstens 120 Aufrufe je Token und Minute. Darüber antwortet Hakerl mit 429; nach dem Beginn der nächsten Minute geht es weiter.
- Höchstens zehn Tokens je Person. Ein Token gilt höchstens 365 Tage.
- Ein Token endet, wenn dein Konto gesperrt wird, wenn ein Admin dein Passwort neu setzt, wenn du dein Passwort änderst, wenn du die Zwei-Faktor-Anmeldung einschaltest oder auf ein anderes Gerät umziehst und wenn ein Admin sie zurücksetzt. Eine Abmeldung im Browser beendet kein Token.
- Solange du ein vorläufiges Passwort ändern oder die Zwei-Faktor-Anmeldung einrichten musst, geht kein Token.
- Im öffentlichen Modus (`PUBLIC_MODE=true`) geht ein Token nur über HTTPS.
- Das Audit-Log der Admins (Einstellungen → Protokoll) zeigt, wann ein Token angelegt und widerrufen wurde. Es zeigt auch, wenn Hakerl ein bekanntes Token abgelehnt hat, je Token und Grund höchstens einmal in der Minute.

## Antworten und Fehler

Eine erfolgreiche Antwort hat den Status 200, 201 oder 204 und, wo es etwas zu sagen gibt, JSON. Ein Fehler hat diese Form:

```json
{ "statusCode": 403, "code": "TOKEN_READ_ONLY", "message": "The access token may only read" }
```

Das Feld `code` bleibt gleich; ein Skript prüft am besten dieses Feld. Der Text in `message` ist Englisch und kann sich ändern. Passen die Daten einer Anfrage nicht zu ihrem Schema, fehlt `code`; dann ist `message` eine Liste, die jedes falsche Feld nennt.

| Status | Code | Bedeutung |
| --- | --- | --- |
| 400 | ohne `code` oder `INVALID_INPUT` | Die Daten passen nicht; `message` nennt das Feld. |
| 401 | `UNAUTHENTICATED` | Ein lesender Aufruf ohne Token, oder ein falsches, ein widerrufenes oder ein abgelaufenes Token. |
| 403 | `CSRF_REJECTED` | Ein ändernder Aufruf ohne `Authorization: Bearer …`: Hakerl behandelt ihn wie einen Aufruf aus dem Browser. |
| 403 | `TOKEN_NOT_ALLOWED` | Diesen Endpunkt gibt es nicht mit einem Token. |
| 403 | `TOKEN_READ_ONLY` | Das Token darf nur lesen. |
| 403 | `TOKEN_NEEDS_HTTPS` | Im öffentlichen Modus nur über HTTPS. |
| 403 | `PASSWORD_CHANGE_REQUIRED` | Erst das vorläufige Passwort im Browser ändern. |
| 403 | `TWO_FACTOR_SETUP_REQUIRED` | Erst die Zwei-Faktor-Anmeldung im Browser einrichten. |
| 403 | `FORBIDDEN` | Deine Rolle im Projekt erlaubt das nicht. |
| 404 | `NOT_FOUND` | Gibt es nicht, oder du siehst es nicht. |
| 409 | verschiedene | Der Stand hat sich geändert, zum Beispiel ist das Projekt archiviert. |
| 429 | `API_RATE_LIMITED` | Mehr als 120 Aufrufe in dieser Minute. |

## Webhooks

Ein Webhook meldet einem anderen System, etwa n8n, dass sich an einer Aufgabe etwas geändert hat. Webhooks sind aus, bis ein Admin sie unter **Einstellungen → System → Webhooks** erlaubt. Danach legt jeder Benutzer seine Webhooks unter **Einstellungen → Schnittstellen** an:

1. „Webhook anlegen“.
2. Die Adresse im anderen System eingeben. Sie beginnt mit `https://`. Ein Host im eigenen Netz, etwa `http://n8n.intern:5678/…`, geht nur, wenn ein Admin ihn unter „Hosts im eigenen Netz“ eingetragen hat.
3. Ein Projekt wählen oder „Alle Projekte, die ich sehe“.
4. Die Ereignisse wählen.
5. Das eigene Passwort und, wenn eingerichtet, den Code aus der App eingeben, dann „Anlegen“.
6. Hakerl zeigt das Geheimnis für die Signatur einmal. Im anderen System hinterlegen.

„Test senden“ schickt sofort ein Ereignis `ping`. „Zustellungen“ zeigt die letzten 20 mit Zustand und Grund.

### Was ankommt

Ein `POST` mit `Content-Type: application/json`, zum Beispiel:

```json
{
  "id": "019abcde-0000-7000-8000-000000000001",
  "event": "task.done",
  "occurredAt": "2026-12-15T09:12:00.000Z",
  "taskId": "019abcde-0000-7000-8000-000000000002",
  "projectId": "019abcde-0000-7000-8000-000000000003",
  "actorId": "019abcde-0000-7000-8000-000000000004"
}
```

Mehr steht nie darin, kein Titel und keine Beschreibung. Was das andere System wissen will, holt es mit einem Zugriffstoken, etwa `GET /api/tasks/<taskId>`. So gelten die Rechte des Moments, in dem es liest.

Dazu kommen diese Kopfzeilen:

| Kopfzeile | Inhalt |
| --- | --- |
| `X-Hakerl-Event` | Die Art, etwa `task.done`, oder `ping` beim Test. |
| `X-Hakerl-Delivery` | Kennung der Zustellung; bei jedem Versuch gleich. Doppelte daran erkennen. |
| `X-Hakerl-Timestamp` | Zeit des Sendens in Sekunden seit 1970. |
| `X-Hakerl-Signature` | `sha256=` und die HMAC-SHA256 über „Zeitstempel.Inhalt“ mit dem Geheimnis. |

Arten: `task.created`, `task.changed` (Fälligkeit, Zuständige, Titel), `task.done`, `task.reopened`, `task.column`, `task.moved`, `task.trashed`, `task.restored`, `comment.created`, `project.created`.

### Signatur prüfen

Das andere System rechnet die Signatur mit dem Geheimnis nach und vergleicht. Ist der Zeitstempel älter als fünf Minuten, verwirft es die Nachricht. Ein Beispiel für Node.js:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// body: der Inhalt genau so, wie er ankam (als Text, nicht neu aus JSON gebaut)
function verify(secret, headers, body) {
  const timestamp = headers["x-hakerl-timestamp"];
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
  const given = headers["x-hakerl-signature"] ?? "";
  const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300;
  return (
    fresh && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  );
}
```

### Zustellung

- Hakerl sendet nur über HTTPS auf Port 443 an Adressen im Internet. Ein Name, der auf eine Adresse im eigenen Netz zeigt, wird abgelehnt; Ausnahmen sind nur die Hosts, die der Admin nennt. Weiterleitungen folgt Hakerl nicht; nach 10 Sekunden ohne Antwort gilt der Versuch als gescheitert.
- Eine Antwort 2xx gilt als angekommen. Bei 408, 429, 5xx oder einem Netzfehler versucht es Hakerl nach 1, 5, 30 und 120 Minuten wieder; jede andere Antwort ist endgültig.
- Nach 20 Fehlern in Folge schaltet sich der Webhook ab. Unter „Schnittstellen“ steht dann „Abgeschaltet“; „Einschalten“ beginnt von vorn.
- Ein Ereignis geht nur hinaus, wenn der Besitzer des Webhooks die Aufgabe beim Senden noch sieht und nicht gesperrt ist.
- Ein Ereignis kann in seltenen Fällen doppelt ankommen, etwa nach einem Neustart. `X-Hakerl-Delivery` ist dann gleich.

## Endpunkte

Diese Liste ist vollständig: Was hier nicht steht, geht nicht mit einem Token. Ein Test vergleicht sie mit der Liste in `apps/api/test/api-token-routes.txt` und mit dem Code. `:id` und ähnliche Teile ersetzt das Skript durch eine Kennung. Die Felder einer Anfrage stehen in `packages/shared/src`; der Server prüft jede Anfrage und nennt im Fehler das Feld, das nicht passt.

| Endpunkt | Mit „Nur lesen“ |
| --- | --- |
| `POST /api/ai/day-plan` | nein |
| `POST /api/ai/handover` | nein |
| `POST /api/ai/handover/apply` | nein |
| `GET /api/ai/handover/people` | ja |
| `POST /api/ai/project` | nein |
| `POST /api/ai/project/apply` | nein |
| `POST /api/ai/projects/:id/extend` | nein |
| `POST /api/ai/projects/:id/extend/apply` | nein |
| `POST /api/ai/projects/:id/status` | nein |
| `GET /api/ai/status` | ja |
| `POST /api/ai/tasks-from-image` | nein |
| `POST /api/ai/tasks-from-text` | nein |
| `POST /api/ai/tasks-from/apply` | nein |
| `POST /api/ai/tasks/:id/elaborate` | nein |
| `POST /api/ai/tasks/:id/elaborate/apply` | nein |
| `POST /api/ai/tasks/:id/merge/:sourceId` | nein |
| `POST /api/ai/tasks/:id/merge/:sourceId/apply` | nein |
| `POST /api/ai/tasks/:id/merge/:sourceId/undo` | nein |
| `POST /api/ai/tasks/:id/risk` | nein |
| `POST /api/ai/tasks/:id/shred` | nein |
| `POST /api/ai/tasks/:id/shred/apply` | nein |
| `POST /api/ai/tasks/:id/summary` | nein |
| `POST /api/approvals/:id/decision` | nein |
| `POST /api/approvals/:id/withdraw` | nein |
| `GET /api/approvals/waiting` | ja |
| `DELETE /api/attachments/:id` | nein |
| `DELETE /api/attachments/:id/cover` | nein |
| `GET /api/attachments/:id/cover` | ja |
| `PUT /api/attachments/:id/cover` | nein |
| `GET /api/attachments/:id/file` | ja |
| `GET /api/attachments/limits` | ja |
| `GET /api/auth/me` | ja |
| `DELETE /api/buttons/:id` | nein |
| `PATCH /api/buttons/:id` | nein |
| `DELETE /api/columns/:id` | nein |
| `PATCH /api/columns/:id` | nein |
| `DELETE /api/comments/:id` | nein |
| `PATCH /api/comments/:id` | nein |
| `GET /api/customers` | ja |
| `GET /api/directory/users` | ja |
| `GET /api/export` | ja |
| `GET /api/favorites` | ja |
| `DELETE /api/fields/:id` | nein |
| `PATCH /api/fields/:id` | nein |
| `GET /api/folders` | ja |
| `POST /api/folders` | nein |
| `DELETE /api/folders/:id` | nein |
| `PATCH /api/folders/:id` | nein |
| `GET /api/inbox` | ja |
| `POST /api/inbox/tasks` | nein |
| `GET /api/labels` | ja |
| `POST /api/labels` | nein |
| `GET /api/my-day` | ja |
| `POST /api/my-day` | nein |
| `DELETE /api/my-day/:taskId` | nein |
| `DELETE /api/my-day/:taskId/time` | nein |
| `PUT /api/my-day/:taskId/time` | nein |
| `PUT /api/my-day/order` | nein |
| `PUT /api/my-day/plan` | nein |
| `DELETE /api/notes/:id` | nein |
| `GET /api/notes/:id` | ja |
| `PATCH /api/notes/:id` | nein |
| `POST /api/notes/:id/restore` | nein |
| `DELETE /api/notes/:id/tasks/:taskId` | nein |
| `PUT /api/notes/:id/tasks/:taskId` | nein |
| `GET /api/notifications` | ja |
| `POST /api/notifications/:id/read` | nein |
| `GET /api/notifications/count` | ja |
| `POST /api/notifications/read-all` | nein |
| `GET /api/project-templates` | ja |
| `POST /api/project-templates` | nein |
| `DELETE /api/project-templates/:id` | nein |
| `PATCH /api/project-templates/:id` | nein |
| `POST /api/project-templates/:id/apply` | nein |
| `GET /api/projects` | ja |
| `POST /api/projects` | nein |
| `GET /api/projects/:id` | ja |
| `PATCH /api/projects/:id` | nein |
| `GET /api/projects/:id/ai` | ja |
| `PUT /api/projects/:id/ai` | nein |
| `POST /api/projects/:id/archive` | nein |
| `GET /api/projects/:id/buttons` | ja |
| `POST /api/projects/:id/buttons` | nein |
| `PUT /api/projects/:id/buttons/order` | nein |
| `POST /api/projects/:id/copy` | nein |
| `GET /api/projects/:id/export` | ja |
| `DELETE /api/projects/:id/favorite` | nein |
| `PUT /api/projects/:id/favorite` | nein |
| `GET /api/projects/:id/fields` | ja |
| `POST /api/projects/:id/fields` | nein |
| `PUT /api/projects/:id/fields/order` | nein |
| `PUT /api/projects/:id/folder` | nein |
| `GET /api/projects/:id/form` | ja |
| `PUT /api/projects/:id/form` | nein |
| `POST /api/projects/:id/form/new-address` | nein |
| `GET /api/projects/:id/notes` | ja |
| `POST /api/projects/:id/notes` | nein |
| `GET /api/projects/:id/notes/trash` | ja |
| `POST /api/projects/:id/owner` | nein |
| `GET /api/projects/:id/people` | ja |
| `POST /api/projects/:id/restore` | nein |
| `GET /api/projects/:id/rules` | ja |
| `POST /api/projects/:id/rules` | nein |
| `PUT /api/projects/:id/shares` | nein |
| `GET /api/projects/:projectId/archive` | ja |
| `POST /api/projects/:projectId/archive-done` | nein |
| `GET /api/projects/:projectId/board` | ja |
| `POST /api/projects/:projectId/columns` | nein |
| `POST /api/projects/:projectId/tasks` | nein |
| `GET /api/projects/:projectId/trash` | ja |
| `DELETE /api/reminders/:id` | nein |
| `GET /api/reports/customers` | ja |
| `GET /api/reports/customers/:id` | ja |
| `GET /api/reports/time` | ja |
| `GET /api/reports/time/export` | ja |
| `GET /api/reports/week` | ja |
| `GET /api/reports/workload` | ja |
| `GET /api/reports/workload/tasks` | ja |
| `DELETE /api/rules/:id` | nein |
| `PATCH /api/rules/:id` | nein |
| `GET /api/saved-filters` | ja |
| `POST /api/saved-filters` | nein |
| `DELETE /api/saved-filters/:id` | nein |
| `PATCH /api/saved-filters/:id` | nein |
| `GET /api/saved-filters/:id/tasks` | ja |
| `GET /api/search` | ja |
| `DELETE /api/subtasks/:id` | nein |
| `PATCH /api/subtasks/:id` | nein |
| `GET /api/task-templates` | ja |
| `POST /api/task-templates` | nein |
| `DELETE /api/task-templates/:id` | nein |
| `PATCH /api/task-templates/:id` | nein |
| `POST /api/task-templates/:id/apply` | nein |
| `DELETE /api/tasks/:id` | nein |
| `GET /api/tasks/:id` | ja |
| `PATCH /api/tasks/:id` | nein |
| `GET /api/tasks/:id/approvals` | ja |
| `POST /api/tasks/:id/approvals` | nein |
| `POST /api/tasks/:id/attachments` | nein |
| `POST /api/tasks/:id/buttons/:buttonId/run` | nein |
| `POST /api/tasks/:id/buttons/undo` | nein |
| `GET /api/tasks/:id/comments` | ja |
| `POST /api/tasks/:id/comments` | nein |
| `GET /api/tasks/:id/history` | ja |
| `POST /api/tasks/:id/links` | nein |
| `GET /api/tasks/:id/notes` | ja |
| `GET /api/tasks/:id/people` | ja |
| `POST /api/tasks/:id/projects` | nein |
| `DELETE /api/tasks/:id/projects/:projectId` | nein |
| `GET /api/tasks/:id/relations` | ja |
| `POST /api/tasks/:id/relations` | nein |
| `DELETE /api/tasks/:id/relations/:relationId` | nein |
| `GET /api/tasks/:id/reminders` | ja |
| `POST /api/tasks/:id/reminders` | nein |
| `POST /api/tasks/:id/restore` | nein |
| `POST /api/tasks/:id/subtasks` | nein |
| `GET /api/tasks/:id/time` | ja |
| `POST /api/tasks/:id/time` | nein |
| `POST /api/tasks/:id/undo-done` | nein |
| `DELETE /api/tasks/:id/watch` | nein |
| `PUT /api/tasks/:id/watch` | nein |
| `POST /api/tasks/bulk` | nein |
| `GET /api/teams` | ja |
| `DELETE /api/time-entries/:id` | nein |
| `DELETE /api/trash/tasks/:id` | nein |
| `GET /api/views/:view` | ja |
| `GET /api/views/counts` | ja |
| `GET /api/views/matrix` | ja |
