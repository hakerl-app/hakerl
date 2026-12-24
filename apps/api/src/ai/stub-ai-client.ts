import { Injectable } from "@nestjs/common";

import {
  AiClient,
  AiClientError,
  type AiCompletion,
  type AiCompletionRequest,
} from "./ai-client.js";

/** Tokens of a text as the stand-in counts them: about four characters each. */
const tokens = (text: string) => Math.ceil(text.length / 4);

/**
 * Stand-in for the model (AI_STUB=1): answers every call at once with a fixed suggestion in
 * the right form, in a few pieces, and counts tokens by the length of the texts. For the
 * browser tests and for looking at the interface without a key. It never runs in production
 * (the configuration refuses that), and it calls nobody.
 */
@Injectable()
export class StubAiClient extends AiClient {
  async complete(request: AiCompletionRequest): Promise<AiCompletion> {
    const web = request.webSearch !== undefined;
    const text = JSON.stringify(
      web ? { ...ANSWERS[request.fn], quellen: [WEB_PAGE.url] } : ANSWERS[request.fn],
    );
    // A picture counts like a block of text of a fixed size.
    const input = tokens(request.system) + tokens(request.input) + (request.image ? 1500 : 0);
    request.onUsage({ input, output: 0 });
    // The search is only played: nothing leaves the computer (K10).
    if (web) {
      request.onSearch?.("WLAN-Controller Migration Anleitung");
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    // In pieces with a breath in between, so that the interface has something to build up.
    const size = Math.ceil(text.length / 6);
    for (let start = 0; start < text.length; start += size) {
      if (request.signal.aborted) throw new AiClientError("ABORTED", "The call was ended");
      request.onDelta(text.slice(start, start + size));
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    request.onUsage({ input, output: tokens(text), ...(web ? { searches: 1 } : {}) });
    return { text, stop: "end", ...(web ? { found: [WEB_PAGE] } : {}) };
  }
}

/** The one page the played search finds. */
const WEB_PAGE = {
  title: "Beispiel: Umstieg Schritt für Schritt",
  url: "https://example.com/umstieg",
};

/** One fixed answer per function, in the form of spec 6.3. */
const ANSWERS = {
  CHECK: { ok: true },
  SUMMARY: {
    kurzfassung:
      "Die Aufgabe ist in Arbeit. Der Stand ist in der Beschreibung festgehalten, die Kommentare klären zwei Rückfragen.",
    offenePunkte: ["Termin mit dem Kunden bestätigen", "Zugangsdaten prüfen"],
  },
  ELABORATE: {
    zusammenfassung: "Die Aufgabe lässt sich in drei Schritten erledigen.",
    schritte: [
      { titel: "Bestand aufnehmen", hinweis: "Was ist da, was fehlt?" },
      { titel: "Umsetzen", hinweis: "In einem Wartungsfenster." },
      { titel: "Prüfen und dokumentieren", hinweis: "" },
    ],
    voraussetzungen: ["Zugang zum System", "Abstimmung mit dem Kunden"],
    risiken: ["Ausfall während der Umstellung"],
    rueckfallplan: "Vorher sichern; im Fehlerfall den alten Stand wiederherstellen.",
    aufwand: "Etwa ein halber Tag",
  },
  PROJECT: {
    name: "Neues Projekt",
    spalten: ["Offen", "In Arbeit", "Erledigt"],
    aufgaben: [
      {
        titel: "Auftakt mit dem Kunden",
        beschreibung: "Ziele und Termine klären.",
        spalte: "Offen",
        faelligInTagen: 3,
        unteraufgaben: ["Termin finden", "Agenda schreiben"],
      },
      {
        titel: "Umsetzung planen",
        beschreibung: "",
        spalte: "Offen",
        faelligInTagen: 7,
        unteraufgaben: [],
      },
    ],
    meilensteine: [{ titel: "Auftakt erledigt", faelligInTagen: 3 }],
  },
  SHRED: {
    schritte: [
      { titel: "Bestand aufnehmen", minuten: 15 },
      { titel: "Ersatz bestellen", minuten: 10 },
      { titel: "Umbau im Wartungsfenster", minuten: 60 },
      { titel: "Funktion prüfen", minuten: 20 },
    ],
  },
  RISK: {
    hinweise: [
      {
        titel: "Keine Sicherung vorhanden",
        begruendung: "Geht beim Umbau etwas schief, fehlt der alte Stand.",
        vorschlag: "Vorher die Konfiguration sichern.",
      },
      {
        titel: "Kunde nicht informiert",
        begruendung: "Während des Umbaus ist das Netz kurz weg.",
        vorschlag: "Den Termin mit dem Kunden abstimmen.",
      },
    ],
  },
  TASKS_TEXT: {
    aufgaben: [
      {
        titel: "Angebot für neue Firewall schicken",
        beschreibung: "Laut Telefonat mit Herrn Berger.",
        kunde: null,
        faellig: null,
        prioritaet: "HIGH",
      },
      {
        titel: "Drucker im 2. Stock prüfen",
        beschreibung: "",
        kunde: null,
        faellig: null,
        prioritaet: "NONE",
      },
      {
        titel: "Zugang für neue Mitarbeiterin anlegen",
        beschreibung: "Start am Montag.",
        kunde: null,
        faellig: null,
        prioritaet: "MEDIUM",
      },
    ],
  },
  TASKS_IMAGE: {
    aufgaben: [
      {
        titel: "Kabel im Serverraum beschriften",
        beschreibung: "Vom Whiteboard.",
        kunde: null,
        faellig: null,
        prioritaet: "NONE",
      },
      {
        titel: "USV-Akkus tauschen",
        beschreibung: "",
        kunde: null,
        faellig: null,
        prioritaet: "HIGH",
      },
    ],
  },
  MERGE: {
    titel: "Router tauschen und Netz prüfen",
    beschreibung: "Beide Aufgaben betreffen den neuen Router.",
    unteraufgaben: [
      { titel: "Ersatzgerät bestellen", erledigt: true },
      { titel: "Router tauschen", erledigt: false },
    ],
    offenePunkte: ["Wann ist das Wartungsfenster?"],
  },
  // Numbers of tasks in the data, as for the day plan.
  HANDOVER: {
    zusammenfassung:
      "In der Zeit stehen zwei Aufgaben an. Der Router-Tausch drängt, der Kunde wartet auf einen Termin.",
    aufgaben: [
      {
        aufgabe: 1,
        stand: "Das Ersatzgerät ist bestellt.",
        naechsterSchritt: "Termin mit dem Kunden abstimmen.",
      },
      {
        aufgabe: 2,
        stand: "Noch nicht begonnen.",
        naechsterSchritt: "Angebot beim Lieferanten anfragen.",
      },
    ],
  },
  PROJECT_EXTEND: {
    aufgaben: [
      {
        titel: "Abnahme mit dem Kunden vereinbaren",
        beschreibung: "Termin und Teilnehmer festlegen.",
        spalte: "Offen",
        faelligInTagen: 7,
        unteraufgaben: ["Checkliste schreiben", "Einladung schicken"],
      },
      {
        titel: "Dokumentation übergeben",
        beschreibung: "",
        spalte: "Offen",
        faelligInTagen: null,
        unteraufgaben: [],
      },
    ],
  },
  PROJECT_STATUS: {
    stand: "Das Projekt läuft. Einige Aufgaben sind erledigt, die meisten sind noch offen.",
    auffaelligkeiten: ["Eine Aufgabe ist überfällig."],
    naechsteSchritte: ["Zuerst die überfällige Aufgabe abschließen."],
  },
  // Numbers of tasks in the data; one that is not there is dropped by the server.
  DAY_PLAN: {
    begruessung:
      "Guten Morgen. Zwei Aufgaben sind überfällig, eine steht in „Meine Aufgaben“. Der Plan unten bringt Ordnung hinein.",
    reihenfolge: [
      { aufgabe: 2, begruendung: "Ist am dringendsten und schnell erledigt." },
      { aufgabe: 1, begruendung: "Braucht Ruhe: am besten gleich danach." },
      { aufgabe: 3, begruendung: "Passt gut an den Schluss." },
    ],
  },
} as const;
