# Hakerl – Schnell erfassen vom Handy

Mit „Teilen“ landet ein Link, ein Text oder eine Notiz aus einer anderen App als Aufgabe in „Meine Aufgaben“ (H3). Am Android-Handy geht das mit der installierten App. Am iPhone geht es mit einem Kurzbefehl. Aus dem Geteilten wird immer genau eine Aufgabe:

- Der Titel ist der geteilte Titel, sonst die erste Zeile des Texts, sonst die Adresse. Er hat höchstens 300 Zeichen.
- Der übrige Text und die Adresse kommen in die Beschreibung.
- Geteilter Text liest kein `#Projekt` und kein `@Person`. So ändert fremder Text weder das Ziel, noch macht er jemanden zuständig.

## Voraussetzung: Hakerl ist vom Handy erreichbar

- **Im Internet** (`docs/BETRIEB-INTERNET.md`): nur über HTTPS. Im öffentlichen Modus lehnt Hakerl ein Token über http ab.
- **Über WireGuard** (`docs/BETRIEB-WIREGUARD.md`): nur, solange der Tunnel am Handy aktiv ist. Für die App am Android-Handy braucht Hakerl außerdem einen Namen mit HTTPS (dort Abschnitt 5), weil der Browser nur so installiert.

Ob das Handy Hakerl erreicht, zeigt der Browser am Handy: Die Adresse von Hakerl öffnet die Anmeldung.

## Android

1. Hakerl im Browser am Handy öffnen und anmelden, am besten in Chrome. Firefox bietet „Teilen“ für installierte Web-Apps nicht an.
2. Im Menü des Browsers (drei Punkte) „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen und bestätigen.
3. In einer anderen App, zum Beispiel Chrome, Gmail oder Notizen: „Teilen“ → „Hakerl“.
4. Hakerl öffnet „Neue Aufgabe“ mit dem Titel und der Beschreibung. „Anlegen“ legt die Aufgabe in „Meine Aufgaben“; „Wohin“ wählt ein anderes Ziel.

Mit dem Schalter „Angaben erkennen“ liest Hakerl im Titel Tag, Uhrzeit und Priorität, zum Beispiel „morgen 9 Uhr“ oder „!hoch“. Er ist bei jedem Teilen zuerst aus.

Steht „Hakerl“ nicht im Menü „Teilen“:

- Die App ist nicht installiert, oder sie wurde vor Version 1.7.0 installiert. Chrome übernimmt die neue Fassung von selbst, das kann aber einen Tag dauern. Schneller: die App vom Startbildschirm entfernen und wie in Schritt 2 neu installieren.
- Die andere App teilt eine Datei, etwa ein Foto. Dateien nimmt Hakerl nicht an, nur Text und Links.

Bist du abgemeldet, meldest du dich zuerst an; danach steht das Geteilte wieder da. Das Geteilte wartet auf dem Handy höchstens einen Tag. Abmelden löscht es.

## iPhone

Das iPhone zeigt Web-Apps nicht im Menü „Teilen“. Dafür gibt es die App „Kurzbefehle“; sie ist auf jedem iPhone dabei. Ein Kurzbefehl schickt das Geteilte mit einem Zugriffstoken an Hakerl. Er legt die Aufgabe sofort an, ohne nachzufragen.

### 1. Token anlegen

Ein eigenes Token je Gerät. So lässt sich ein verlorenes Handy aussperren, ohne die anderen zu stören.

1. Im Browser: **Einstellungen → Sicherheit → Zugriffstokens → „Token anlegen“**.
2. Name: der Name des Geräts, zum Beispiel „iPhone Anna“.
3. Zugriff: „Lesen und schreiben“. Mit „Nur lesen“ antwortet Hakerl mit 403.
4. Gültig für: 90 Tage (Vorgabe). Danach legst du ein neues an und trägst es im Kurzbefehl ein.
5. Passwort eingeben, „Anlegen“, das Token kopieren. Hakerl zeigt es nur dieses eine Mal.

Darunter steht der Abschnitt **„Kurzbefehl fürs Handy“** mit der Adresse für den Kurzbefehl, zum Beispiel `https://hakerl.firma.example/api/inbox/tasks`. Mit „Kopieren“ kopieren.

Am einfachsten schickst du dir Token und Adresse in einer Notiz an dich selbst, kopierst beides am iPhone und löschst die Notiz danach.

### 2. Kurzbefehl „In Hakerl“

1. App „Kurzbefehle“ öffnen, unten „Kurzbefehle“, oben rechts „+“.
2. Oben auf den Namen tippen, „Umbenennen“, `In Hakerl` eingeben.
3. Oben auf den Namen tippen, „Details“ (oder das Zeichen „i“), „Im Share-Sheet anzeigen“ einschalten, „Fertig“.
4. Oben steht jetzt „Empfangen: Beliebig von Share-Sheet“. Auf „Beliebig“ tippen und nur **Text**, **URLs** und **Safari-Webseiten** eingeschaltet lassen.
5. „Aktion hinzufügen“, nach `Inhalte von URL abrufen` suchen und antippen.
6. Auf „URL“ tippen und die Adresse aus den Einstellungen einfügen.
7. Auf den Pfeil neben der Aktion tippen, damit alle Felder erscheinen:
   - **Methode:** `POST`
   - **Header:** „Neuen Header hinzufügen“, Schlüssel `Authorization`, Text `Bearer ` (mit Leerzeichen) und direkt danach das Token.
   - **Hauptteil anfordern:** `JSON`
   - „Neues Feld hinzufügen“ → „Text“, Schlüssel `text`. Im Feld „Text“ in der Leiste über der Tastatur „Kurzbefehleingabe“ wählen.
8. Optional: Aktion `Benachrichtigung anzeigen` darunter, Text `In Hakerl gespeichert`.
9. Oben rechts „Fertig“.

Ausprobieren: In Safari eine Seite öffnen, „Teilen“ → „In Hakerl“. Beim ersten Mal fragt das iPhone, ob der Kurzbefehl Hakerl erreichen darf: „Immer erlauben“. Die Seite steht danach in „Meine Aufgaben“, mit der Adresse als Titel.

### 3. Kurzbefehl „Neue Aufgabe“, auch für Siri

Dieser Kurzbefehl fragt nach dem Text und liest darin Tag, Uhrzeit und Priorität.

1. Neuer Kurzbefehl, Name `Neue Aufgabe`. „Im Share-Sheet anzeigen“ bleibt aus.
2. Aktion `Nach Eingabe fragen`, Frage `Was ist zu tun?`.
3. Aktion `Inhalte von URL abrufen` wie oben, mit Adresse, Methode, Header und JSON. Das Feld `text` bekommt „Angegebene Eingabe“.
4. Ein zweites Feld: „Neues Feld hinzufügen“ → „Boolesch“, Schlüssel `parse`, Wert „Wahr“.
5. „Fertig“.

Jetzt reicht „Hey Siri, Neue Aufgabe“ und dann zum Beispiel „Morgen 9 Uhr Zahnarzt anrufen“. Die Aufgabe heißt „Zahnarzt anrufen“ und ist morgen um 9 Uhr fällig, in deiner Zeitzone aus den Einstellungen.

### Das Token im Kurzbefehl

- Das Token steht im Kurzbefehl. Wer den Kurzbefehl hat, legt in deinem Namen Aufgaben an und kann alles, was „Lesen und schreiben“ erlaubt (`docs/API.md`).
- **Einen Kurzbefehl nie über „Teilen“ weitergeben.** Die Kopfzeile mit dem Token geht mit.
- Kurzbefehle werden über iCloud mit deinen anderen Apple-Geräten abgeglichen. Das Token liegt damit auch dort.
- Ist das Handy weg: das Token unter „Zugriffstokens“ widerrufen. Ab dann antwortet Hakerl dem Kurzbefehl mit 401.

## Was am iPhone geprüft ist

Hakerl läuft in den Tests auch in WebKit, der Technik von Safari, in der Größe eines iPhones. Einiges zeigt nur ein echtes Gerät. Probiere es nach dem Einrichten einmal durch:

- Hakerl zum Home-Bildschirm hinzufügen und von dort öffnen. Der Streifen um die Uhr und die Dynamic Island hat die Farbe der Seite, auch quer gehalten liegt nichts darunter. Nach einem Wechsel zwischen hell und dunkel übernimmt iOS die Farbe manchmal erst, wenn du Hakerl schließt und neu öffnest.
- Benachrichtigungen einschalten. Am iPhone geht das nur in der App vom Home-Bildschirm aus.
- Eine Karte lange drücken und in eine andere Spalte ziehen.
- Eine Aufgabe diktieren.
- Ein Foto aufnehmen und an eine Aufgabe hängen.
- Den Kurzbefehl „In Hakerl“ aus einer anderen App verwenden.

## Wenn es nicht klappt

Der Kurzbefehl zeigt die Antwort von Hakerl, wenn du „Benachrichtigung anzeigen“ mit „Inhalte von URL“ als Text verwendest. Ein Fehler hat ein Feld `code` (siehe `docs/API.md`).

| Antwort | Bedeutung | Was zu tun ist |
| --- | --- | --- |
| 201 | Die Aufgabe ist angelegt. | Nichts. |
| 400 | Nichts geteilt, zu lang, eine Adresse ohne `http` oder `https`, oder ein falscher Schlüssel im JSON. | Die Schlüssel heißen genau `title`, `text`, `url` und `parse`. Ein Titel hat höchstens 1000 Zeichen, ein Text 20 000. |
| 401 | Das Token gilt nicht. | Abgelaufen oder widerrufen; oder das Konto wurde gesperrt, das Passwort neu gesetzt oder geändert, oder die Zwei-Faktor-Anmeldung eingeschaltet, umgezogen oder zurückgesetzt. Ein neues Token anlegen und im Kurzbefehl eintragen. Eine Abmeldung im Browser beendet kein Token. |
| 403 `TOKEN_READ_ONLY` | Das Token darf nur lesen. | Ein Token „Lesen und schreiben“ anlegen. |
| 403 `CSRF_REJECTED` | Die Kopfzeile `Authorization` fehlt oder ist falsch geschrieben. | Header prüfen: `Authorization`, Wert `Bearer ` und das Token. |
| 403 `TOKEN_NEEDS_HTTPS` | Hakerl läuft im öffentlichen Modus und der Kurzbefehl ruft `http://` auf. | Die Adresse mit `https://` eintragen. |
| 429 | Mehr als 120 Aufrufe in einer Minute mit diesem Token. | Eine Minute warten. |
| keine Antwort | Hakerl ist nicht erreichbar. | Über WireGuard: Tunnel am Handy einschalten. Sonst die Adresse im Browser am Handy prüfen. |

## Ohne Netz arbeiten

Im Keller oder im Serverraum gibt es oft kein Netz. Mit „Offline-Nutzung“ öffnet sich Hakerl trotzdem. Das geht am Handy und am Rechner, wenn Hakerl über `https` geöffnet ist.

1. Mit Verbindung: „Einstellungen“ → „Arbeitsweise“ → „Dieses Gerät“ → „Offline-Nutzung“ einschalten.
2. Hakerl kurz offen lassen. Es holt „Mein Tag“, „Meine Aufgaben“, die Ansichten und die Aufgaben daraus. Ein Projekt ist dabei, wenn du es auf diesem Gerät geöffnet hast.
3. Ohne Netz steht oben „Ohne Verbindung. Stand von …“. Du kannst lesen, Aufgaben anlegen und Aufgaben abhaken. Alles andere geht erst wieder mit Verbindung.
4. Kommt das Netz zurück, sendet Hakerl alles von selbst, solange es offen ist. Sonst beim nächsten Öffnen. Was der Server ablehnt, steht mit Grund unter „Ansehen“ im „Ausgang“.

Das solltest du wissen:

- Deine Aufgaben liegen dann bis zu sieben Tage unverschlüsselt im Speicher des Browsers. Schalte es nur auf einem Gerät ein, das dir gehört und eine Sperre hat.
- Abmelden und Ausschalten löschen alles vom Gerät. Ist noch etwas nicht gesendet, fragt Hakerl vorher.
- Ein iPhone löscht Daten von Seiten, die lange nicht offen waren. Leg Hakerl dort auf den Home-Bildschirm und öffne es ab und zu mit Verbindung.
