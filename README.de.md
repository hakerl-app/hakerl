# Hakerl

**Aufgaben, Kanban-Boards und Projekte für kleine Teams, am eigenen Server. Die KI schlägt vor, entscheiden tust du.**

[English](README.md) · [Installieren](docs/INSTALL.md) · [Änderungen](CHANGELOG.md) · [Mitmachen](CONTRIBUTING.md) · [Sicherheit](SECURITY.md)

Hakerl ersetzt Microsoft To Do und Planner und plant ganze Projekte mit Zeitleiste, Abhängigkeiten und Meilensteinen. Es läuft mit Docker Compose am eigenen Server, speichert alles in einer PostgreSQL-Datenbank und geht am Computer, am Tablet und am Handy. „Hakerl“ ist österreichisch für das kleine Häkchen an einer erledigten Aufgabe.

## Was es kann

- **Aufgaben und „Mein Tag“:** Fälligkeit, Erinnerungen, Wiederholungen, Unteraufgaben, Prioritäten, Abhängigkeiten, Zeiterfassung, Stundenplan für den Tag.
- **Projekte:** Kanban-Board, Liste, Tabelle, Kalender und Zeitleiste (Gantt), Abhängigkeiten, Meilensteine, Unterprojekte, Swimlanes, Auslastung je Person, eigene Felder, Notizen, Kunden. Ohne kritischen Pfad und ohne Sprints.
- **Zusammenarbeit:** private oder geteilte Projekte, Rechte je Projekt, Kommentare mit Erwähnungen, Freigaben, Änderungen in Echtzeit, Benachrichtigungen per Push und E-Mail. Private Projekte anderer sieht auch der Admin nicht.
- **Deutsch und Englisch:** Jeder schaltet mit „DE | EN“ oben im Menü für sich um; E-Mails und Push folgen der Wahl.
- **Automatisieren:** Vorlagen, Buttons, Wenn-dann-Regeln, interne Anfrageformulare, Wochenbericht.
- **KI (auf Wunsch):** macht aus Text oder Foto Aufgaben, zerlegt sie in Schritte, entwirft Projekte, fasst zusammen. Sie nutzt die Anthropic-API mit deinem Schlüssel und einem Monatsbudget. Jeder Vorschlag ist bearbeitbar und wartet auf deine Bestätigung. Ohne Schlüssel geht alles andere trotzdem.
- **Am Handy:** als App installierbar (PWA), offline nutzbar, Teilen an Hakerl, Anmeldung mit Face ID oder Fingerabdruck (Passkeys).
- **Schnittstellen:** REST-API mit Tokens, Webhooks, Kalender-Abo, Import aus Microsoft Planner und Trello, Export als CSV, Excel und JSON, Browser-Erweiterung, Anmeldung mit Microsoft, E-Mail an Aufgabe.
- **Betrieb:** Sicherung jede Nacht mit geprüftem Rückweg, Updates aus der App, Zwei-Faktor-Anmeldung, Protokoll, Anleitungen für Internet und WireGuard.

Hakerl ist für Menschen mit Konto. Gastzugänge und öffentliche Freigabe-Links gibt es nicht.

## Installieren

Du brauchst einen Server mit Debian 12 oder neuer, 4 GB Arbeitsspeicher und Docker. In [docs/INSTALL.md](docs/INSTALL.md) steht jeder Schritt als Befehl zum Kopieren.

Weitere Anleitungen:

| Datei | Inhalt |
| --- | --- |
| [docs/SICHERUNG.md](docs/SICHERUNG.md) | Sicherung jede Nacht und Wiederherstellung |
| [docs/UPDATE.md](docs/UPDATE.md) | Neue Version einspielen, mit Rückweg |
| [docs/BETRIEB-INTERNET.md](docs/BETRIEB-INTERNET.md) | Freigabe ins Internet mit HTTPS: Caddy, vorhandener Proxy oder Cloudflare Tunnel |
| [docs/BETRIEB-WIREGUARD.md](docs/BETRIEB-WIREGUARD.md) | Gemieteter Server, erreichbar nur durch einen WireGuard-Tunnel |
| [docs/API.md](docs/API.md) | Schnittstelle für Skripte mit Zugriffstokens |
| [docs/ANBINDUNGEN.md](docs/ANBINDUNGEN.md) | Anmeldung mit Microsoft, E-Mail an Aufgabe, Browser-Erweiterung |
| [docs/HANDY.md](docs/HANDY.md) | Schnell erfassen vom Handy: Teilen am Android-Handy, Kurzbefehl am iPhone |

## Entwickeln

| Datei | Inhalt |
| --- | --- |
| [docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md) | Lokale Entwicklung, Befehle, Tests |

Den größten Teil des Codes hat Claude Code geschrieben, ein KI-Agent zum Programmieren, nach einer schriftlichen Spezifikation. Über 3600 Unit- und API-Tests und mehr als 580 Browser-Tests prüfen ihn.

## Betreuung

Hakerl wird von [Daniel Leitgeb](https://github.com/flaash88) betreut.

## Lizenz

[GNU Affero General Public License 3.0](LICENSE) (AGPL-3.0-only). Du darfst Hakerl nutzen, ändern und weitergeben, auch in der Firma. Wer anderen eine geänderte Version über ein Netz anbietet, muss ihnen deren Quellcode geben.

Die Schriften Inter und Space Grotesk stehen unter der SIL Open Font License 1.1.
