import { dataBlock, DATA_RULE, fitTexts, LANGUAGE_RULE, STYLE_RULE, textBudget } from "./rules.js";

/** What "Schreddern" (K11) knows of a task: never attachments, never comments. */
export interface ShredInput {
  readonly title: string;
  readonly description: string;
  /** The checklist items the task has already. */
  readonly subtasks: readonly { readonly title: string; readonly done: boolean }[];
  readonly project: string;
  readonly customer: string | null;
}

export const SHRED_SYSTEM = [
  "Du zerlegst eine Aufgabe aus einer Aufgabenverwaltung in kleine Schritte, mit denen man sofort anfangen kann. Die Aufgaben kommen oft aus der IT-Betreuung kleiner Firmen.",
  DATA_RULE,
  "Gib zurück:",
  "- schritte: vier bis sieben Schritte in der Reihenfolge, in der man sie erledigt. Je Schritt ein kurzer titel, der eine Tätigkeit nennt (zum Beispiel „Seriennummer vom Typenschild notieren“), und minuten: wie lange der Schritt etwa dauert, als ganze Zahl zwischen 5 und 120.",
  "Jeder Schritt ist in höchstens zwei Stunden zu schaffen. Wiederhole keine Unteraufgabe, die es schon gibt.",
  STYLE_RULE,
  LANGUAGE_RULE,
].join("\n");

/** JSON schema of the answer. The server checks the answer again (aiShredSchema). */
export const SHRED_SCHEMA = {
  type: "object",
  properties: {
    schritte: {
      type: "array",
      items: {
        type: "object",
        properties: { titel: { type: "string" }, minuten: { type: "integer" } },
        required: ["titel", "minuten"],
        additionalProperties: false,
      },
    },
  },
  required: ["schritte"],
  additionalProperties: false,
} as const;

/** The data for the model, cut so that the whole block has at most `maxChars` characters. */
export function shredInput(task: ShredInput, maxChars: number): string {
  const build = (budget: number): string => {
    const [title = "", description = "", project = "", customer = "", ...rest] = fitTexts(
      [
        task.title,
        task.description,
        task.project,
        task.customer ?? "",
        ...task.subtasks.map((subtask) => subtask.title),
      ],
      budget,
    );
    const subtasks = rest
      .map((text, index) => ({ titel: text, erledigt: task.subtasks[index]?.done ?? false }))
      .filter((subtask) => subtask.titel !== "");
    return dataBlock({
      titel: title,
      beschreibung: description,
      projekt: project,
      kunde: customer === "" ? null : customer,
      unteraufgaben: subtasks,
    });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}
