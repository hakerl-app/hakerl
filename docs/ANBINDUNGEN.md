# Hakerl – Anbindungen (F2, F6, F7, F8)

Diese Anleitung richtet vier Dinge ein. Jedes geht für sich, keines ist nötig:

1. **Anmeldung mit Microsoft:** Wer ein Konto in Hakerl hat, meldet sich mit dem Microsoft-Konto der Firma an.
2. **E-Mail an Aufgabe:** Eine Mail an die persönliche Adresse wird eine Aufgabe in „Meine Aufgaben“.
3. **Browser-Erweiterung:** Eine Webseite mit einem Klick als Aufgabe speichern, in Chrome, Edge und Firefox.
4. **Fremde Kalender:** Die Termine von heute aus Outlook, Google und anderen stehen im Stundenplan von „Mein Tag“.

Teil 1 und 2 richtet ein Admin ein, unter „Einstellungen“ → „System“. Teil 3 und 4 richtet jeder selbst ein.

## Voraussetzungen

- Hakerl 1.10.0 oder neuer, für Teil 4 1.16.0 (`docs/UPDATE.md`).
- `APP_SECRET` steht in der `.env`. Hakerl verschlüsselt damit den Clientschlüssel und das Passwort des Postfachs. Prüfen:

  ```bash
  cd /opt/hakerl && grep -c '^APP_SECRET=.' .env
  ```

  Die Antwort ist `1`. Bei `0` hilft `docs/UPDATE.md`, Abschnitt „Installationen von vor Version 1.0.0“.

- Die Adresse von Hakerl ist eingetragen: „Einstellungen“ → „System“ → „Adresse der App“, zum Beispiel `https://hakerl.example.at`.
- Der Server erreicht für Teil 1 `login.microsoftonline.com` über Port 443 und für Teil 2 den IMAP-Server, meist über Port 993. Für Teil 4 erreicht er die Kalender im Internet über Port 443, zum Beispiel `outlook.office365.com` oder `calendar.google.com`.

## 1. Anmeldung mit Microsoft (F2)

Hakerl leitet zur Anmeldeseite von Microsoft weiter und bekommt von dort nur Name, Adresse und die feste Kennung des Kontos. Es liest keine Mails, Dateien oder Kalender.

### 1.1 App in Microsoft Entra ID anlegen

Du brauchst dort eine Rolle, die Apps anlegen darf, zum Beispiel „Anwendungsadministrator“. Am schnellsten geht es mit der Azure CLI, zum Beispiel in der Azure Cloud Shell unter `https://shell.azure.com`. Die erste Zeile anpassen, dann alles einfügen:

```bash
HAKERL_URL="https://hakerl.example.at"

APP_ID=$(az ad app create \
  --display-name "Hakerl" \
  --sign-in-audience AzureADMyOrg \
  --web-redirect-uris "$HAKERL_URL/api/auth/microsoft/callback" \
  --query appId --output tsv)
az ad app update --id "$APP_ID" \
  --optional-claims '{"idToken":[{"name":"email","essential":false}]}'
SECRET=$(az ad app credential reset --id "$APP_ID" \
  --display-name "Hakerl" --years 1 --query password --output tsv)

echo "Verzeichnis-ID (Mandant): $(az account show --query tenantId --output tsv)"
echo "Anwendungs-ID (Client):   $APP_ID"
echo "Clientschlüssel:          $SECRET"
```

Auf dem eigenen Rechner geht vorher `az login --allow-no-subscriptions`.

Der Clientschlüssel ist nur jetzt zu sehen. Er gilt ein Jahr; trag dir das Ende in den Kalender ein. Schreib ihn nicht in Dateien oder Mails.

**Ohne Befehle, im Browser:** Unter `https://entra.microsoft.com` „App-Registrierungen“ → „Neue Registrierung“, Name „Hakerl“, „Nur Konten in diesem Organisationsverzeichnis“, Umleitungs-URI „Web“ mit der Adresse aus Hakerl (dort mit „Kopieren“). Danach „Zertifikate & Geheimnisse“ → „Neuer geheimer Clientschlüssel“ und den **Wert** kopieren, nicht die ID.

### 1.2 In Hakerl eintragen

„Einstellungen“ → „System“ → „Anmeldung mit Microsoft“:

1. Verzeichnis-ID, Anwendungs-ID und Clientschlüssel eintragen und speichern.
2. „Verbindung prüfen“ (I12). Hakerl fragt Microsoft nach dem Verzeichnis und prüft Anwendungs-ID und Clientschlüssel. Niemand meldet sich dabei an. Bei einem Fehler nennt die Zeile darunter Ursache und Abhilfe.
3. Prüfen, ob die angezeigte Umleitungs-URI dieselbe ist wie in der App. Das kann „Verbindung prüfen“ nicht sehen.
4. Den Schalter „Anmeldung mit Microsoft“ einschalten.
5. In einem privaten Fenster „Mit Microsoft anmelden“ ausprobieren. Das eigene Fenster offen lassen.

### 1.3 Was gilt

- Hakerl legt nie ein Konto an. Der Admin legt es zuerst an; der Anmeldename muss die Adresse des Microsoft-Kontos sein.
- Beim ersten Mal findet Hakerl das Konto über die Adresse, danach nur noch über die feste Kennung. Eine neue Adresse bei Microsoft ändert nichts.
- Die Anmeldung mit Passwort bleibt immer. Der zweite Faktor in Hakerl gilt auch nach der Anmeldung mit Microsoft.
- Ein gesperrtes Konto kommt auch über Microsoft nicht hinein.
- Trennen: selbst unter „Einstellungen“ → „Sicherheit“ → „Microsoft-Konto“, oder ein Admin unter „Benutzer“.
- Wer bei Microsoft gesperrt wird, bleibt in Hakerl angemeldet, bis die Sitzung endet. Sperr das Konto deshalb auch in Hakerl.

### 1.4 Clientschlüssel erneuern

Vor dem Ende des Schlüssels, mit der Anwendungs-ID aus Hakerl:

```bash
az ad app credential reset --id "ANWENDUNGS-ID" --append \
  --display-name "Hakerl" --years 1 --query password --output tsv
```

Den neuen Wert in Hakerl als Clientschlüssel eintragen und speichern. Den alten danach in Entra ID unter „Zertifikate & Geheimnisse“ löschen.

## 2. E-Mail an Aufgabe (F6)

Hakerl holt jede Minute höchstens 50 Mails aus einem Postfach und **löscht jede Mail danach**, auch wenn keine Aufgabe daraus wird. Nimm deshalb ein eigenes, neues Postfach, nie eines, das jemand liest.

### 2.1 Das Postfach

Nötig ist ein Postfach mit IMAP und Anmeldung mit Benutzer und Passwort, zum Beispiel `aufgaben@example.at`.

- **Microsoft 365 (Exchange Online) geht nicht direkt.** Microsoft erlaubt bei IMAP nur noch OAuth, und Hakerl meldet sich mit Passwort an. Nimm ein Postfach beim Anbieter der Webseite oder am eigenen Mailserver.
- **Anbieter mit zweitem Faktor** verlangen meist ein App-Passwort.
- **Adressen mit Plus:** Jede Person bekommt eine eigene Adresse wie `aufgaben+k3y8x2m4q7ab@example.at`. Das kennen die meisten Mailserver. Bei Postfix heißt die Einstellung `recipient_delimiter`:

  ```bash
  sudo postconf -e 'recipient_delimiter = +' && sudo systemctl reload postfix
  ```

  Ausprobieren: Schick eine Mail an `aufgaben+test@example.at`. Kommt sie im Postfach an, passt es.

Ob der Server das Postfach erreicht (Name anpassen):

```bash
openssl s_client -connect imap.example.at:993 -servername imap.example.at -verify_return_error </dev/null 2>/dev/null | grep -E "Verify return code|\* OK"
```

`Verify return code: 0 (ok)` muss dastehen. Hakerl prüft das Zertifikat immer.

### 2.2 In Hakerl eintragen

„Einstellungen“ → „System“ → „Postfach für Aufgaben“:

1. Adresse, IMAP-Server, Port, Verschlüsselung, Benutzer und Passwort eintragen und speichern.
2. „Verbindung prüfen“. Dabei bleibt jede Mail unberührt.
3. „Mails abrufen“ einschalten.
4. „Persönliche Adresse verlangen“ eingeschaltet lassen. Absender lassen sich fälschen; der Schlüssel in der Adresse schützt davor. Nur wenn der Mailserver kein Plus kennt, schaltest du es aus.

Darunter steht der letzte Abruf, der letzte Fehler und wie viele Mails heute zu Aufgaben wurden oder verworfen wurden, je Grund. Absender und Inhalt stehen dort nie.

### 2.3 Benutzen

Die eigene Adresse steht unter „Einstellungen“ → „Arbeitsweise“ → „Aufgaben per E-Mail“. Am besten als Kontakt speichern.

- Der Betreff wird der Titel, der Text die Beschreibung, erlaubte Anhänge kommen mit.
- Es zählt nur eine Mail, die von der Adresse kommt, mit der man in Hakerl angemeldet ist.
- Höchstens 30 Aufgaben je Person und Stunde. Automatische Mails, etwa Abwesenheitsnotizen, verwirft Hakerl.
- Hakerl antwortet nie auf eine Mail.
- Ist die Adresse in falsche Hände geraten: „Neue Adresse“. Die alte nimmt danach nichts mehr an.

## 3. Browser-Erweiterung (F7)

Die Erweiterung liegt in Hakerl selbst; sie steht in keinem Store. Beide Dateien gibt es unter „Einstellungen“ → „Sicherheit“ → „Browser-Erweiterung“. Sie spricht nur mit der eigenen Adresse von Hakerl.

### 3.1 Chrome und Edge

1. „Für Chrome und Edge herunterladen“ und die ZIP-Datei in einen Ordner entpacken, der bleibt.
2. `chrome://extensions` öffnen, in Edge `edge://extensions`.
3. „Entwicklermodus“ einschalten, „Entpackte Erweiterung laden“ und den Ordner wählen.

Nach einem Update von Hakerl: die neue ZIP-Datei in denselben Ordner entpacken und auf der Seite der Erweiterungen „Neu laden“ klicken.

### 3.2 Firefox, zum Ausprobieren

`about:debugging` → „Dieser Firefox“ → „Temporäres Add-on laden“ und die ZIP-Datei wählen. Firefox ab Version 140. Nach einem Neustart von Firefox ist sie wieder weg.

### 3.3 Firefox, dauerhaft

Firefox behält nur signierte Erweiterungen. Die Signatur macht Mozilla kostenlos, ohne dass die Erweiterung öffentlich wird. Einmal für alle, durch den Admin:

1. Unter `https://addons.mozilla.org/developers/addon/api/key/` ein Konto anlegen und Schlüssel erzeugen.
2. Auf einem Rechner mit Node.js, die ersten vier Zeilen anpassen. Die Kennung muss weltweit einmalig sein, deshalb eine mit der eigenen Domain:

   ```bash
   HAKERL_URL="https://hakerl.example.at"
   KENNUNG="hakerl@example.at"
   export WEB_EXT_API_KEY="user:…"
   export WEB_EXT_API_SECRET="…"

   mkdir hakerl-firefox && cd hakerl-firefox
   curl -fsSo erweiterung.zip "$HAKERL_URL/erweiterung/hakerl-firefox.zip"
   unzip -q erweiterung.zip -d src
   sed -i "s/erweiterung@hakerl.local/$KENNUNG/" src/manifest.json
   npx web-ext sign --channel=unlisted --source-dir src --artifacts-dir signiert
   ls signiert
   ```

3. Die Datei `.xpi` aus `signiert` an alle geben. Ein Klick oder Ziehen in ein Fenster von Firefox installiert sie.

Mozilla bekommt dabei den Quelltext der Erweiterung, aber keine Adresse und kein Token. Nach einem Update von Hakerl den Schritt 2 wiederholen; die Kennung bleibt dieselbe.

### 3.4 Einrichten

1. In Hakerl unter „Einstellungen“ → „Sicherheit“ → „Zugriffstokens“ ein Token „Lesen und schreiben“ anlegen, für jeden Browser ein eigenes.
2. Auf das Symbol der Erweiterung klicken → „Einrichten“, die Adresse von Hakerl und das Token eintragen, „Speichern und prüfen“.
3. Der Browser fragt nach der Berechtigung für diese eine Adresse. Zustimmen.

Danach: ein Klick auf das Symbol oder Alt+Umschalt+H öffnet das Fenster „In Hakerl speichern“. Ein Rechtsklick auf Seite, Link oder markierten Text legt die Aufgabe direkt in „Meine Aufgaben“.

Ist ein Gerät verloren: das Token in Hakerl widerrufen. Die Erweiterung kann dann nichts mehr.

## 4. Fremde Kalender (F8)

Hakerl liest einen Kalender über seine Abo-Adresse (iCalendar, endet oft auf `.ics`). Es schreibt nie hinein.

1. Die Adresse holen:
   - **Outlook im Web:** „Einstellungen“ → „Kalender“ → „Freigegebene Kalender“ → „Kalender veröffentlichen“. Kalender und „Kann alle Details anzeigen“ wählen, „Veröffentlichen“, dann den Link **ICS** kopieren. Fehlt der Punkt, hat die Firma das Veröffentlichen abgeschaltet.
   - **Google Kalender:** „Einstellungen“ → den Kalender links wählen → „Kalender integrieren“ → „Privatadresse im iCal-Format“ kopieren.
   - **Andere:** die Adresse für ein Abo, mit `https://` oder `webcal://`.
2. In Hakerl unter „Einstellungen“ → „Arbeitsweise“ → „Fremde Kalender“ einen Namen und die Adresse eintragen.
3. „Mein Tag“ → „Stundenplan“ öffnen. Die Termine von heute stehen neben den Aufgaben.

Hakerl holt die Termine höchstens alle 15 Minuten. Outlook selbst liefert Änderungen oft erst nach Stunden aus.

Wer die Adresse kennt, liest den Kalender. Darum speichert Hakerl sie verschlüsselt und zeigt danach nur den Rechner. Adressen im eigenen Netz gehen nicht.

## Sicherung

Clientschlüssel und Passwort des Postfachs stehen verschlüsselt in der Datenbank. Eine Sicherung nach `docs/SICHERUNG.md` nimmt sie mit; ohne das alte `APP_SECRET` müssen beide neu eingetragen werden. Dasselbe gilt für die Adressen fremder Kalender.

## Prüfen

- Microsoft: Die Anmeldeseite zeigt „Mit Microsoft anmelden“. Nach der Anmeldung steht unter „Einstellungen“ → „Sicherheit“ → „Microsoft-Konto“ „Verbunden mit …“.
- Hakerl leitet zu Microsoft weiter (Adresse anpassen):

  ```bash
  curl -s -o /dev/null -w '%{redirect_url}\n' "https://hakerl.example.at/api/auth/microsoft/start" | cut -c1-50
  ```

  Die Antwort beginnt mit `https://login.microsoftonline.com/`.

- Mail: Schick eine Mail mit dem Betreff „Test“ an die eigene Adresse. Nach höchstens zwei Minuten steht „Test“ in „Meine Aufgaben“ und das Postfach ist leer.
- Erweiterung: Eine Seite speichern. Die Erweiterung meldet „Gespeichert.“ und „In Hakerl öffnen“ zeigt die Aufgabe.

## Fehlersuche

| Meldung oder Zeichen | Ursache und Abhilfe |
| --- | --- |
| Microsoft zeigt `AADSTS50011` | Die Umleitungs-URI in der App ist eine andere als in Hakerl. Beide müssen gleich sein, mit `https` und ohne Schrägstrich am Ende. |
| Microsoft zeigt `AADSTS50105` | In Entra ID ist „Zuweisung erforderlich“ eingeschaltet. Unter „Unternehmensanwendungen“ → „Hakerl“ → „Benutzer und Gruppen“ die Leute zuweisen. |
| Microsoft zeigt `AADSTS65001` | Es fehlt die Zustimmung. Unter „App-Registrierungen“ → „Hakerl“ → „API-Berechtigungen“ „Administratorzustimmung erteilen“. |
| Nach Microsoft: Es gibt kein Konto mit dieser Adresse | Der Admin legt das Konto an, mit der Adresse des Microsoft-Kontos als Anmeldename. |
| Die Anmeldung mit Microsoft scheitert plötzlich bei allen | Meist ist der Clientschlüssel abgelaufen: Abschnitt 1.4. Bis dahin geht die Anmeldung mit Passwort. |
| „Verbindung prüfen“ meldet einen Fehler bei der Anmeldung | Benutzer oder Passwort stimmt nicht, oder der Anbieter verlangt ein App-Passwort. |
| Eine Mail wird keine Aufgabe | Der Stand des Abrufs nennt den Grund. „Absender unbekannt“: von einer anderen Adresse geschickt. „Schlüssel fehlt oder falsch“: an eine alte Adresse geschickt. |
| Bei einem fremden Kalender steht ein Grund, oder im Stundenplan „Nicht aktuell“ | Die Adresse gilt nicht mehr, oder der Anbieter antwortet gerade nicht. Die letzten Termine bleiben stehen. Gilt die Adresse nicht mehr: eine neue holen (Abschnitt 4) und eintragen. |
| Die Erweiterung meldet ein falsches Token | Das Token ist abgelaufen oder widerrufen. Ein neues anlegen und eintragen. |

Mehr zeigt das Protokoll der API:

```bash
cd /opt/hakerl && docker compose logs --since 1h api | grep -iE "microsoft|mail"
```
