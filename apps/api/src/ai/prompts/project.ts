import { type AiProjectDraft, COLUMNS_PER_PROJECT, daysBetween } from "@hakerl/shared";

import { dataBlock, DATA_RULE, fitTexts, STYLE_RULE, textBudget } from "./rules.js";

/** What "Projekt erzeugen" (K2) is given (spec 6.3). */
export interface ProjectInput {
  /** Today on the clocks of the user: "YYYY-MM-DD". */
  readonly today: string;
  /** What the project is about, in the user's own words. */
  readonly description: string;
  readonly customer: string | null;
  /** The day the project should be finished ("YYYY-MM-DD"), or null. */
  readonly targetDate: string | null;
}

export const PROJECT_SYSTEM = [
  "Du entwirfst ein Projekt für eine Aufgabenverwaltung mit Kanban-Board. Du bekommst eine kurze Beschreibung in den Worten einer Person, dazu vielleicht den Kunden und einen Zieltermin. Daraus machst du einen Entwurf, den die Person danach selbst bearbeitet. Die Projekte kommen oft aus der IT-Betreuung kleiner Firmen.",
  DATA_RULE,
  "Gib zurück:",
  "- name: ein kurzer Name für das Projekt, höchstens 60 Zeichen.",
  "- spalten: die Spalten des Boards von links nach rechts, drei bis fünf. Die letzte Spalte ist die für Erledigtes. Ohne besonderen Grund nimm „Offen“, „In Arbeit“, „Erledigt“.",
  "- aufgaben: die Aufgaben in der Reihenfolge, in der man sie angeht, höchstens 25. Je Aufgabe: titel (nennt eine Tätigkeit), beschreibung (ein bis drei Sätze, oder leer), spalte (der Name einer der Spalten, nie die letzte: am Anfang ist nichts erledigt), faelligInTagen (ganze Zahl: in so vielen Tagen ab heute soll die Aufgabe fertig sein; null, wenn sich kein Termin ergibt) und unteraufgaben (kurze Schritte, höchstens acht; leer, wenn die Aufgabe keine braucht).",
  "- meilensteine: die wichtigen Termine des Projekts, höchstens fünf, je mit titel und faelligInTagen. Leer, wenn es keine gibt.",
  "Zu den Terminen: Steht ein Zieltermin in den Daten (tageBisZiel), dann liegt kein Termin danach, und die Aufgaben verteilen sich sinnvoll davor. Ohne Zieltermin schätze vorsichtig, oder setze null.",
  STYLE_RULE,
  "Antworte in der Sprache, in der die Beschreibung geschrieben ist. Ist das nicht zu erkennen, antworte auf Deutsch.",
].join("\n");

const DUE = { anyOf: [{ type: "integer" }, { type: "null" }] } as const;

/** JSON schema of the answer (spec 6.3). The server checks the answer again. */
export const PROJECT_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    spalten: { type: "array", items: { type: "string" } },
    aufgaben: {
      type: "array",
      items: {
        type: "object",
        properties: {
          titel: { type: "string" },
          beschreibung: { type: "string" },
          spalte: { type: "string" },
          faelligInTagen: DUE,
          unteraufgaben: { type: "array", items: { type: "string" } },
        },
        required: ["titel", "beschreibung", "spalte", "faelligInTagen", "unteraufgaben"],
        additionalProperties: false,
      },
    },
    meilensteine: {
      type: "array",
      items: {
        type: "object",
        properties: { titel: { type: "string" }, faelligInTagen: DUE },
        required: ["titel", "faelligInTagen"],
        additionalProperties: false,
      },
    },
  },
  required: ["name", "spalten", "aufgaben", "meilensteine"],
  additionalProperties: false,
} as const;

const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters:
 * the description first, then the customer.
 */
export function projectInput(input: ProjectInput, maxChars: number): string {
  const build = (budget: number): string => {
    const [description = "", customer = ""] = fitTexts(
      [input.description, input.customer ?? ""],
      budget,
    );
    return dataBlock({
      heute: input.today,
      wochentag: WEEKDAYS[new Date(`${input.today}T00:00:00.000Z`).getUTCDay()] ?? "",
      beschreibung: description,
      kunde: customer === "" ? null : customer,
      zieltermin: input.targetDate,
      tageBisZiel: input.targetDate === null ? null : daysBetween(input.today, input.targetDate),
    });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}

/** The name of the done column that a draft gets when the model named one column only. */
const DONE_COLUMN = "Erledigt";

/**
 * Puts a draft in order, so that a project can be made of it as it stands:
 *
 * - every column once (case does not count), at least two, the last one for what is done;
 * - every task in one of the columns that is not the last: a task that names another one,
 *   or the done column, goes into the first.
 */
export function tidyDraft(draft: AiProjectDraft): AiProjectDraft {
  const seen = new Set<string>();
  const columns = draft.spalten
    .filter((name) => {
      const key = name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, COLUMNS_PER_PROJECT);
  if (columns.length < 2) {
    columns.push(seen.has(DONE_COLUMN.toLowerCase()) ? "Offen" : DONE_COLUMN);
    // "Erledigt" alone becomes "Offen", "Erledigt": the done column stays the last one.
    if (columns[1] === "Offen") columns.reverse();
  }
  const open = columns.slice(0, -1);
  const first = open[0] ?? "";
  return {
    ...draft,
    spalten: columns,
    aufgaben: draft.aufgaben.map((task) => ({
      ...task,
      spalte: open.find((name) => name.toLowerCase() === task.spalte.toLowerCase()) ?? first,
    })),
  };
}
