# Barrierefreiheit (J4)

Stand: 30. November 2026. Dieses Dokument sagt, wie gut Hakerl ohne Maus, mit großer Schrift, mit erzwungenen Farben und mit Bedienungshilfen zu benutzen ist, und womit das belegt ist.

## Maßstab

- WCAG 2.2, Stufe A und AA: 55 Kriterien. 4.1.1 (Syntaxanalyse) ist in WCAG 2.2 entfallen und fehlt deshalb.
- Dazu die strengeren eigenen Regeln: Bedienflächen mindestens 44 px (WCAG verlangt in 2.5.8 nur 24 px), Kontrast von Text mindestens 4,5:1, Farbe nie alleiniger Hinweis, alles mit der Tastatur bedienbar.
- Gilt für alle sieben Templates, hell und dunkel, am Desktop (1280 bis 1440 px) und am Handy.

## Werkzeuge und Grenzen

| Werkzeug | Was es prüft |
| --- | --- |
| axe-core 4 über Playwright | Regeln für WCAG 2.0, 2.1 und 2.2, A und AA, auf jeder Seite und in den wichtigen Dialogen |
| Eigene Messungen im Browser | Bedienflächen von 44 px, Überlauf am Rand, sichtbarer und nicht verdeckter Fokus, Linien bei erzwungenen Farben |
| Erzwungene Farben | `forcedColors: "active"` in Chromium, wie der Kontrastmodus von Windows |
| Breite und Zoom | 320 px Breite (1.4.10); Zoom 200 % als Fenster von 640 px (1.4.4); Textabstände nach 1.4.12 |
| ARIA-Snapshot von Playwright | Baum der Bedienungshilfen: Namen, Rollen, Reihenfolge |
| Kontrast der Farbwerte | `packages/shared/src/tokens.contrast.test.ts`: jeder Text 4,5:1, jede Form 3:1, für alle Templates |
| Stil-Inventar | `e2e/tests/style-inventory.spec.ts`: jede Schaltfläche und jedes Feld hat das Aussehen eines Bausteins |

**Grenzen.** Im Sandkasten gibt es keinen echten Screenreader. Was NVDA, JAWS oder VoiceOver vorlesen, ist aus dem Baum der Bedienungshilfen abgeleitet, nicht gehört. Erzwungene Farben sind die Nachbildung von Chromium, nicht Windows selbst. Die Prüfung der Textabstände misst den Überlauf am Rand, nicht jeden abgeschnittenen Text. Dafür steht am Ende eine Liste für eine spätere Prüfung von Hand.

## Seiten und Zustände

Die Liste der Seiten steht in `e2e/support/pages.ts`; Stil-Inventar und Prüfung der Barrierefreiheit teilen sie. Es sind 43 Seiten: Mein Tag, Meine Aufgaben, Geplant, Wichtig, Mir zugewiesen, Projekte, Archiv der Projekte, Ordner, gespeicherte Filter, Neues Projekt, Neue Liste, Suche, ein Projekt als Board, Liste, Tabelle, Bahnen, Kalender (Monat, Woche), Zeitleiste, Einstellungen, Übersicht, Archiv und Papierkorb, und alle Bereiche der Einstellungen mit den vier Unterseiten der KI. Dazu Anmeldung, „Passwort ändern“ und die Fehlerseite. Dialoge und Zustände prüfen die Tests der jeweiligen Funktion mit denselben Messungen, hell und dunkel, desktop und phone: zum Beispiel „Neue Aufgabe“, Befehlssuche, das Fenster einer Aufgabe mit allen Auswahlen, Zugriffstokens, Kalender-Abo, Webhooks, Import, Auskunft, „Endgültig löschen“ und „Zwei-Faktor-Anmeldung einrichten“.

## Ergebnis je Kriterium

Ergebnis: **erfüllt**, **nicht anwendbar** oder **Befund** (mit Nummer, siehe „Befunde“). Abkürzungen für die Belege:

- **A**: `e2e/tests/accessibility.spec.ts`, axe auf jeder Seite, hell und dunkel, desktop und phone
- **T**: derselbe Test, Rundgang mit der Tastatur
- **F**: derselbe Test, erzwungene Farben
- **R**: derselbe Test, 320 px, Zoom 200 % und Textabstand
- **S**: Snapshot des Baums der Bedienungshilfen (Abschnitt „Lesereihenfolge“)
- **H**: von Hand im Code und in der Oberfläche geprüft

| Nr. | Kriterium | Stufe | Ergebnis | Beleg |
| --- | --- | --- | --- | --- |
| 1.1.1 | Nicht-Text-Inhalt | A | erfüllt | A; Symbole sind `aria-hidden` neben Text oder tragen `aria-label`; der QR-Code der Zwei-Faktor-Anmeldung steht auch als Text da (`e2e/tests/two-factor.spec.ts`) |
| 1.2.1 | Nur Audio und nur Video (aufgezeichnet) | A | nicht anwendbar | Kein Audio und kein Video; die Töne (J6) tragen keine Information |
| 1.2.2 | Untertitel (aufgezeichnet) | A | nicht anwendbar | wie 1.2.1 |
| 1.2.3 | Audiodeskription oder Alternative | A | nicht anwendbar | wie 1.2.1 |
| 1.2.4 | Untertitel (live) | AA | nicht anwendbar | wie 1.2.1 |
| 1.2.5 | Audiodeskription (aufgezeichnet) | AA | nicht anwendbar | wie 1.2.1 |
| 1.3.1 | Info und Beziehungen | A | erfüllt | A; S: Landmarken, Überschriften, Listen, Regionen, Tabellen mit `scope`, Beschriftungen an jedem Feld |
| 1.3.2 | Bedeutungstragende Reihenfolge | A | erfüllt | S; T: die Reihenfolge im Code ist die sichtbare |
| 1.3.3 | Sensorische Eigenschaften | A | erfüllt | H: Hinweise nennen Namen, nie nur Form, Farbe oder Lage |
| 1.3.4 | Ausrichtung | AA | erfüllt | H: `orientation: any` im Manifest, keine Sperre im Code; `e2e/tests/mobile.spec.ts` |
| 1.3.5 | Zweck der Eingabe bestimmen | AA | erfüllt | H: `autocomplete` mit `username`, `current-password`, `new-password`, `one-time-code`, `name` an den eigenen Angaben |
| 1.4.1 | Benutzung von Farbe | A | erfüllt | H und Tests je Funktion: Zustände stehen als Wort oder Zeichen da („Überfällig“, „Erledigt-Spalte“, „Aus“), z. B. `e2e/support/board.ts` |
| 1.4.2 | Steuerung von Audio | A | erfüllt | Töne sind kürzer als 3 s und abschaltbar (J6, `e2e/tests/effects.spec.ts`) |
| 1.4.3 | Kontrast (Minimum) | AA | erfüllt | A (Regel `color-contrast` auf jeder Seite); `packages/shared/src/tokens.contrast.test.ts` für alle Templates |
| 1.4.4 | Text vergrößern | AA | erfüllt | R: Zoom 200 % ohne Überlauf auf jeder Seite |
| 1.4.5 | Bilder von Text | AA | erfüllt | H: kein Text als Bild; Name der App und Titel sind Schrift |
| 1.4.10 | Umfließen | AA | erfüllt nach W1 | R: 320 px ohne Überlauf auf jeder Seite. Board, Tabelle, Kalender und Zeitleiste rollen in ihrem eigenen Bereich: zweidimensionale Inhalte, erlaubt |
| 1.4.11 | Kontrast von Nicht-Text | AA | erfüllt nach W2, W4 und W6 | `tokens.contrast.test.ts` (Formen 3:1), `apps/web/src/styles/field-line.test.ts`, F |
| 1.4.12 | Textabstand | AA | erfüllt | R: Zeilenhöhe 1,5, Abstände nach 1.4.12, kein Überlauf |
| 1.4.13 | Inhalt bei Hover oder Fokus | AA | erfüllt | H: es gibt keine Tooltips; Menüs und Auswahlen öffnen nur auf Klick oder Taste und schließen mit Escape |
| 2.1.1 | Tastatur | A | erfüllt | T; Board mit Ziehgriff für die Tastatur (`e2e/tests/board.spec.ts`), Zeitleiste und Kalender über die Felder der Aufgabe |
| 2.1.2 | Keine Tastaturfalle | A | erfüllt | T; Dialoge schließen mit Escape (Tests je Dialog) |
| 2.1.4 | Tastenkürzel mit einem Zeichen | A | erfüllt nach W5 | Schalter „Kürzel mit einer Taste“; `apps/web/src/search/search.test.tsx`, `apps/web/src/routes/settings/work-effects.test.tsx` |
| 2.2.1 | Zeitbegrenzung anpassbar | A | erfüllt | H: Hinweise mit „Rückgängig“ bleiben, solange Zeiger oder Fokus darauf liegen (`e2e/tests/undo.spec.ts`). Der zweite Schritt der Anmeldung gilt zehn Minuten; das ist für die Sicherheit nötig, und die Anmeldung lässt sich neu beginnen |
| 2.2.2 | Pausieren, Beenden, Ausblenden | A | erfüllt | Bewegung ohne Ende (ruhiges Pulsieren, J6) endet mit „Bewegung und Effekte“ aus oder „Bewegung reduzieren“ des Geräts (`e2e/tests/effects.spec.ts`) |
| 2.3.1 | Höchstens dreimaliges Blitzen | A | erfüllt | H: nichts blitzt; Konfetti ist abschaltbar |
| 2.4.1 | Blöcke umgehen | A | erfüllt | „Zum Inhalt springen“ (`apps/web/src/layout/app-shell.test.tsx`); Landmarken (S) |
| 2.4.2 | Seite mit Titel | A | erfüllt | H und `apps/web/src/routes/settings/settings.test.tsx`: der Tab nennt Seite oder Bereich |
| 2.4.3 | Fokus-Reihenfolge | A | erfüllt | T; Fokus nach Dialogen zurück zum Auslöser (Tests je Dialog) |
| 2.4.4 | Zweck eines Links (im Kontext) | A | erfüllt | A (`link-name`); S: Links tragen den Titel der Aufgabe oder den Namen des Ziels |
| 2.4.5 | Mehrere Wege | AA | erfüllt | Hauptmenü, Suche, Befehlssuche, Favoriten |
| 2.4.6 | Überschriften und Beschriftungen | AA | erfüllt | A; S |
| 2.4.7 | Fokus sichtbar | AA | erfüllt nach W4 | T (auch Menüzeilen und aktive Einträge), F |
| 2.4.11 | Fokus nicht verdeckt (Minimum) | AA | erfüllt nach W3 | T: die Mitte jedes Fokus ist frei |
| 2.5.1 | Zeigergesten | A | erfüllt | Wischen in „Eingang aufräumen“ hat Knöpfe daneben (`e2e/tests/tidy-up.spec.ts`) |
| 2.5.2 | Zeigerabbruch | A | erfüllt | H: Handlungen auslösen beim Loslassen (Klick); Ziehen lässt sich durch Zurückführen abbrechen |
| 2.5.3 | Beschriftung im Namen | A | erfüllt | S und H: der Name einer Schaltfläche beginnt mit ihrem sichtbaren Wort; wo der Name mehr sagt („Zu „Mein Tag“ hinzufügen: …“ zu „Hinzufügen“), steht das Wort darin |
| 2.5.4 | Auslösung durch Bewegung | A | nicht anwendbar | Nichts reagiert auf Schütteln oder Neigen |
| 2.5.7 | Ziehbewegungen | AA | erfüllt | Karten wechseln die Spalte auch über „Verschieben“ im Fenster der Aufgabe; Termine über die Felder der Aufgabe; Reihenfolge in Listen über „Nach oben“ und „Nach unten“ |
| 2.5.8 | Zielgröße (Minimum) | AA | erfüllt | A und alle Tests je Funktion: Bedienflächen mindestens 44 px |
| 3.1.1 | Sprache der Seite | A | erfüllt | `lang="de"` oder `lang="en-GB"`, schon vor dem Start der App, und Wechsel mit der Sprache der Oberfläche (`apps/web/src/i18n/index.ts`); A (`html-has-lang`) |
| 3.1.2 | Sprache von Teilen | AA | erfüllt | H: Texte in anderer Sprache gibt es nur von Benutzern (Titel, Kommentare); in der Oberfläche nur die Namen der Sprachen im Umschalter (J8), jeder mit eigenem `lang` |
| 3.2.1 | Bei Fokus | A | erfüllt | T: der Fokus allein ändert nichts |
| 3.2.2 | Bei Eingabe | A | erfüllt | H: Schalter und Auswahlen speichern sofort und sagen es; der Kontext wechselt nicht |
| 3.2.3 | Konsistente Navigation | AA | erfüllt | Hauptmenü und Kopfzeile auf jeder Seite gleich (S) |
| 3.2.4 | Konsistente Erkennung | AA | erfüllt | Stil-Inventar: gleiche Funktion, gleicher Baustein und gleiches Wort (V4) |
| 3.2.6 | Konsistente Hilfe | A | nicht anwendbar | Es gibt keine Hilfe in der App, nur die Anleitungen unter `docs/` |
| 3.3.1 | Fehlererkennung | A | erfüllt | Fehler stehen am Feld als Beschreibung (`aria-describedby`, `aria-invalid`); Tests je Formular |
| 3.3.2 | Beschriftungen oder Anweisungen | A | erfüllt | A (`label`); Beschriftung über jedem Feld |
| 3.3.3 | Fehlervorschlag | AA | erfüllt | Fehlertexte sagen, was zu tun ist („Bitte gib den Namen des Kontos ein.“) |
| 3.3.4 | Fehlervermeidung (Recht, Geld, Daten) | AA | erfüllt | Papierkorb und „Rückgängig“; Endgültiges fragt nach, „Endgültig löschen“ verlangt den Namen |
| 3.3.7 | Redundante Eingabe | A | erfüllt | H: nichts muss zweimal eingegeben werden; „Neues Passwort wiederholen“ ist für die Sicherheit nötig |
| 3.3.8 | Barrierefreie Authentifizierung (Minimum) | AA | erfüllt | Passwortmanager und Einfügen gehen (`autocomplete`); der Code der App lässt sich einfügen (`one-time-code`) |
| 4.1.2 | Name, Rolle, Wert | A | erfüllt | A; S: Schalter, Auswahlen, Umschalter und Kästchen mit Rolle und Zustand |
| 4.1.3 | Statusmeldungen | AA | erfüllt | `role="status"` und `role="alert"` für „Gespeichert“, Hinweise, Laden und Fehler |

### Eigene Regeln

| Regel | Ergebnis | Beleg |
| --- | --- | --- |
| Bedienflächen mindestens 44 px | erfüllt | `tooSmallTargets` in `e2e/support/checks.ts`, in A und in den Tests jeder Funktion |
| Kontrast von Text mindestens 4,5:1 | erfüllt | A; `tokens.contrast.test.ts` |
| Farbe nie alleiniger Hinweis | erfüllt | wie 1.4.1 |
| Tastaturbedienung | erfüllt | T; wie 2.1.1 |

## Befunde

| Nr. | Befund | Kriterium | Stand | Test |
| --- | --- | --- | --- | --- |
| W1 | Einstellungen → KI ragte bei 320 px 50 px über den Rand (vier Teile im Umschalter); Woche und Zeitleiste 1 bis 2 px | 1.4.10 | behoben: unter 360 px ein Auswahlfeld, Umschalter mit weniger Abstand | R |
| W2 | Bei erzwungenen Farben verschwanden Ränder, Zustände und Fokus, die als Schatten gezeichnet sind: Felder, Kästchen, Haken, Auswahlknöpfe, Karten zur Wahl, Umschalter, Schalter, Zeile für Neues | 1.4.11, 2.4.7 | behoben: eigener Block für erzwungene Farben in `apps/web/src/styles/index.css` | F |
| W3 | In der Tabelle am Handy lag ein fokussierter Spaltenkopf unter der festen Titelspalte | 2.4.11 | behoben: die Tabelle rollt ihn daneben | T |
| W4 | Menüzeilen und der aktive Eintrag von Auswahl und Befehlssuche zeigten den Fokus nur als Fläche | 2.4.7, 1.4.11 | behoben: Umriss wie bei jedem Fokus | T |
| W5 | „N“ und „/“ ließen sich nicht abschalten | 2.1.4 | behoben: Schalter „Kürzel mit einer Taste“ | Unit-Tests |
| W6 | Die Linie der Felder hatte etwa 1,3:1 | 1.4.11 | behoben: Linie in der Farbe der Spur (3:1 und mehr) | `field-line.test.ts`, `tokens.contrast.test.ts` |

**Geprüft ohne Befund:** Der Fokus kehrt nach einer Wahl im Menü auch am Handy zum Menüknopf zurück. Der Ziehgriff einer Karte liegt sichtbar über der Karte; er nimmt nur keine Klicks an.

**Beobachtung für die Prüfung von Hand:** Zahlen im Hauptmenü stehen im Namen des Links mit einem Leerzeichen vor dem Komma („Geplant , 5 Aufgaben“). Das ist kein Verstoß; ein Screenreader liest es mit einer kleinen Pause.

## Lesereihenfolge

So liest ein Screenreader sechs Abläufe, nach dem Snapshot des Baums der Bedienungshilfen (Desktop, Beispieldaten).

1. **Anmeldung:** Hauptbereich → „Hakerl“ → Überschrift „Anmelden“ (Ebene 1) → Bereich für Fehler (leer) → Feld „E-Mail-Adresse“ → Feld „Passwort“ → „Anmelden“.
2. **Mein Tag:** „Zum Inhalt springen“ → Seitenleiste mit „Hauptmenü“ (Hakerl, „Neue Aufgabe“, Mein Tag, Meine Aufgaben, „Geplant, 5 Aufgaben“, Wichtig, „Mir zugewiesen, 2 Aufgaben“, Bereich „Projekte und Listen“ mit „Neu“ und den Projekten, Einstellungen, „Menü von …“) → Kopfzeile: Überschrift „Mein Tag“ (Ebene 1), Datum und Zahl offener Aufgaben, „Suchen“, „Benachrichtigungen“ → Hauptbereich: Feld „Neue Aufgabe für heute“, Auswahl „Wohin die neue Aufgabe kommt“, Bereich „Heute“ (Ebene 2) mit leerem Zustand, Bereich „Vorschläge“ (Ebene 2) mit je Aufgabe einem Link und „Zu „Mein Tag“ hinzufügen: …“.
3. **Board:** Hauptmenü wie oben → Kopfzeile: „Kunden-Onboarding“ (Ebene 1), Gruppe „Ansicht“ mit Board, Liste, Tabelle, Kalender, „Filter“, „Menü des Projekts“ → Hauptbereich: Gruppe „Board“, je Spalte ein Bereich mit Überschrift (Ebene 2), Zahl der Aufgaben, „Menü der Spalte …“ und der Liste der Karten. Jede Karte: Kästchen „Erledigt: …“, Link mit dem Titel, Labels, Fälligkeit, Unteraufgaben, Zuständige, dann „Karte verschieben: …“.
4. **Aufgabe:** Dialog mit dem Titel der Aufgabe → Überschrift (Ebene 2) → „Menü der Aufgabe“, „Schließen“ → Feld „Titel“ → Bereich „Angaben“ mit den Auswahlen Fälligkeit, Fortschritt, Start, Priorität, Kunde, Labels, Zuständige → Bereiche „Beschreibung“, „Unteraufgaben“ (je Unteraufgabe Titel und Minuten), „Abhängigkeiten“, „Anhänge“, „Kommentare“ mit Feld „Kommentar schreiben“, jeweils mit Überschrift (Ebene 3) → Fuß mit „Angelegt von …“.
5. **Neue Aufgabe:** Dialog „Neue Aufgabe“ → Überschrift (Ebene 2) → ein Satz, wohin die Aufgabe kommt → „Schließen“ → Feld „Titel der neuen Aufgabe“ → Auswahl „Wohin“ → „Anlegen“ (gesperrt, solange der Titel fehlt) → Bereich für den Stand.
6. **Einstellungen → Sicherheit:** Kopfzeile „Einstellungen“ (Ebene 1) → Navigation „Bereiche“ mit allen Bereichen → Überschrift „Sicherheit“ (Ebene 2) → Bereiche „Zwei-Faktor-Anmeldung“, „Aktive Sitzungen“, „Zugriffstokens“, „Letzte Anmeldungen“, „Auskunft über meine Daten“, jeweils mit Überschrift (Ebene 3).

## Für eine spätere Prüfung mit NVDA oder VoiceOver

Diese Punkte lassen sich nur mit einem echten Screenreader beurteilen. Je Punkt: NVDA mit Firefox und Chrome unter Windows, VoiceOver mit Safari unter macOS und iOS.

- [ ] Anmelden mit Passwort und Code der App; Fehlermeldungen werden sofort vorgelesen.
- [ ] Mein Tag: eine Aufgabe über die Zeile anlegen, einen Vorschlag übernehmen; die Meldung „… hinzugefügt“ mit „Rückgängig“ wird angesagt.
- [ ] Board: eine Karte mit dem Ziehgriff und den Pfeiltasten in eine andere Spalte bringen; Start, Ziel und Abbruch werden angesagt.
- [ ] Fenster einer Aufgabe: Fälligkeit, Zuständige und Labels über die Auswahlen setzen; der aktive Eintrag einer Liste wird beim Bewegen mit den Pfeilen vorgelesen.
- [ ] Befehlssuche mit Strg+K: Treffer und Befehle werden beim Bewegen angesagt, auch ihre Gruppe.
- [ ] Tabelle: Sortieren über die Spaltenköpfe; der neue Zustand (`aria-sort`) wird angesagt.
- [ ] Kalender und Zeitleiste: Monat und Woche wechseln; die Aufgaben eines Tages sind als Liste erreichbar.
- [ ] Fokus-Tunnel und „Eingang aufräumen“: die Leertaste und die Knöpfe; der Fortschritt wird angesagt.
- [ ] Einstellungen: Schalter sagen Name, Zustand und Beschreibung; „Gespeichert“ wird angesagt.
- [ ] Zugriffstoken und Kalender-Adresse: der Kasten mit dem Geheimnis bekommt den Fokus, „Kopieren“ meldet den Erfolg.
- [ ] Import: die Vorschau wird nach der Wahl der Datei vorgelesen.
- [ ] Benachrichtigungen: die Zahl an der Glocke ändert sich in Echtzeit und wird angesagt, ohne den Fokus zu nehmen.
- [ ] Windows-Kontrastmodus (echt, nicht nachgebildet): Felder, Kästchen, Schalter und Fokus sind sichtbar.
