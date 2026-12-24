import { dataBlock, DATA_RULE, fitTexts, LANGUAGE_RULE, STYLE_RULE, textBudget } from "./rules.js";

/** What "Risiko-Check" (K15) knows of a task: never attachments, never comments. */
export interface RiskInput {
  readonly title: string;
  readonly description: string;
  /** The due date as "YYYY-MM-DD", with a time of day "YYYY-MM-DD HH:MM", or null. */
  readonly due: string | null;
  readonly customer: string | null;
  readonly subtasks: readonly { readonly title: string; readonly done: boolean }[];
}

export const RISK_SYSTEM = [
  "Du prüfst eine Aufgabe aus einer Aufgabenverwaltung auf Stolperfallen, bevor jemand mit ihr anfängt. Die Aufgaben kommen oft aus der IT-Betreuung kleiner Firmen.",
  DATA_RULE,
  "Gib zurück:",
  "- hinweise: zwei bis drei Stolperfallen, die wichtigste zuerst. Je Hinweis ein kurzer titel, eine begruendung in einem Satz (warum es hier schiefgehen kann) und ein vorschlag in einem Satz (was man vorher tun sollte).",
  "Nenne nur, was zu dieser Aufgabe passt, nichts Allgemeines. Ist die Fälligkeit knapp, darf das ein Hinweis sein.",
  STYLE_RULE,
  LANGUAGE_RULE,
].join("\n");

/** JSON schema of the answer. The server checks the answer again (aiRiskSchema). */
export const RISK_SCHEMA = {
  type: "object",
  properties: {
    hinweise: {
      type: "array",
      items: {
        type: "object",
        properties: {
          titel: { type: "string" },
          begruendung: { type: "string" },
          vorschlag: { type: "string" },
        },
        required: ["titel", "begruendung", "vorschlag"],
        additionalProperties: false,
      },
    },
  },
  required: ["hinweise"],
  additionalProperties: false,
} as const;

/** The data for the model, cut so that the whole block has at most `maxChars` characters. */
export function riskInput(task: RiskInput, maxChars: number): string {
  const build = (budget: number): string => {
    const [title = "", description = "", customer = "", ...rest] = fitTexts(
      [
        task.title,
        task.description,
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
      faellig: task.due,
      kunde: customer === "" ? null : customer,
      unteraufgaben: subtasks,
    });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}
