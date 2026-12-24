import {
  dataBlock,
  DATA_RULE,
  fitTexts,
  LANGUAGE_RULE,
  STYLE_RULE,
  textBudget,
  WEB_RULE,
  WEB_STYLE_RULE,
} from "./rules.js";

/** What "Aufgabe ausarbeiten" (K1) knows of a task (spec 6.3): never attachments. */
export interface ElaborateInput {
  readonly title: string;
  readonly description: string;
  /** The checklist items the task has already. */
  readonly subtasks: readonly { readonly title: string; readonly done: boolean }[];
  readonly labels: readonly string[];
  readonly project: string;
  readonly customer: string | null;
}

const system = (web: boolean) =>
  [
    "Du arbeitest eine Aufgabe aus einer Aufgabenverwaltung aus: Du machst aus ihr einen Plan, mit dem jemand die Arbeit erledigen kann. Die Aufgaben kommen oft aus der IT-Betreuung kleiner Firmen.",
    DATA_RULE,
    "Gib zurück:",
    "- zusammenfassung: zwei bis drei Sätze. Worum geht es, was ist das Ziel?",
    "- schritte: die Arbeitsschritte in der Reihenfolge, in der man sie erledigt, höchstens zwölf. Je Schritt ein kurzer titel, der eine Tätigkeit nennt (zum Beispiel „Sicherung des alten Controllers anlegen“), und ein hinweis, worauf dabei zu achten ist. Der hinweis ist leer, wenn es nichts zu sagen gibt. Wiederhole keine Unteraufgabe, die es schon gibt.",
    "- voraussetzungen: was vor Beginn da sein oder geklärt sein muss, je Punkt ein kurzer Satz.",
    "- risiken: was schiefgehen kann, je Punkt ein kurzer Satz.",
    "- rueckfallplan: was zu tun ist, wenn es schiefgeht. Leer, wenn die Aufgabe keinen braucht.",
    "- aufwand: eine grobe Schätzung in Worten, zum Beispiel „etwa zwei Stunden“ oder „ein halber Tag“. Schreibe „nicht abschätzbar“, wenn die Angaben dafür nicht reichen.",
    ...(web
      ? [
          "- quellen: die Adressen der Treffer, aus denen etwas in den Plan eingeflossen ist, unverändert abgeschrieben. Leer, wenn du nichts daraus verwendet hast. In den anderen Feldern stehen keine Adressen.",
          WEB_RULE,
          WEB_STYLE_RULE,
        ]
      : [STYLE_RULE]),
    LANGUAGE_RULE,
  ].join("\n");
export const ELABORATE_SYSTEM = system(false);
/** The same, when the AI may search the web (K10). */
export const ELABORATE_WEB_SYSTEM = system(true);

/** JSON schema of the answer (spec 6.3). The server checks the answer again. */
export const ELABORATE_SCHEMA = {
  type: "object",
  properties: {
    zusammenfassung: { type: "string" },
    schritte: {
      type: "array",
      items: {
        type: "object",
        properties: { titel: { type: "string" }, hinweis: { type: "string" } },
        required: ["titel", "hinweis"],
        additionalProperties: false,
      },
    },
    voraussetzungen: { type: "array", items: { type: "string" } },
    risiken: { type: "array", items: { type: "string" } },
    rueckfallplan: { type: "string" },
    aufwand: { type: "string" },
  },
  required: [
    "zusammenfassung",
    "schritte",
    "voraussetzungen",
    "risiken",
    "rueckfallplan",
    "aufwand",
  ],
  additionalProperties: false,
} as const;

/** The same with the addresses of the pages that were used (K10). */
export const ELABORATE_WEB_SCHEMA = {
  ...ELABORATE_SCHEMA,
  properties: {
    ...ELABORATE_SCHEMA.properties,
    quellen: { type: "array", items: { type: "string" } },
  },
  required: [...ELABORATE_SCHEMA.required, "quellen"],
} as const;

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters:
 * title and description first, then the lists. What has no room is left out.
 */
export function elaborateInput(task: ElaborateInput, maxChars: number): string {
  const build = (budget: number): string => {
    const [title = "", description = "", project = "", customer = "", ...rest] = fitTexts(
      [
        task.title,
        task.description,
        task.project,
        task.customer ?? "",
        ...task.labels,
        ...task.subtasks.map((subtask) => subtask.title),
      ],
      budget,
    );
    const labels = rest.slice(0, task.labels.length).filter((label) => label !== "");
    const subtasks = rest
      .slice(task.labels.length)
      .map((text, index) => ({ titel: text, erledigt: task.subtasks[index]?.done ?? false }))
      .filter((subtask) => subtask.titel !== "");
    return dataBlock({
      titel: title,
      beschreibung: description,
      projekt: project,
      kunde: customer === "" ? null : customer,
      labels,
      unteraufgaben: subtasks,
    });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}
