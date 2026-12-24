import { dataBlock, DATA_RULE, fitTexts, LANGUAGE_RULE, STYLE_RULE, textBudget } from "./rules.js";

/** What "Zusammenfassen" (K3) knows of a task: its texts, never its attachments. */
export interface SummaryInput {
  readonly title: string;
  readonly description: string;
  /** Oldest first. */
  readonly comments: readonly {
    readonly author: string;
    readonly at: Date;
    readonly body: string;
  }[];
}

export const SUMMARY_SYSTEM = [
  "Du fasst eine Aufgabe aus einer Aufgabenverwaltung zusammen: ihre Beschreibung und den Verlauf der Kommentare.",
  DATA_RULE,
  "Gib zurück:",
  "- kurzfassung: höchstens fünf Sätze. Worum geht es, was ist der Stand, was wurde entschieden?",
  "- offenePunkte: was noch zu klären oder zu tun ist, je Punkt ein kurzer Satz. Eine leere Liste, wenn nichts offen ist.",
  STYLE_RULE,
  LANGUAGE_RULE,
].join("\n");

/** JSON schema of the answer (spec 6.3). The server checks the answer again. */
export const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    kurzfassung: { type: "string" },
    offenePunkte: { type: "array", items: { type: "string" } },
  },
  required: ["kurzfassung", "offenePunkte"],
  additionalProperties: false,
} as const;

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters.
 * The title and the description come first; of the comments the newest count most, so they
 * are served before the older ones. A comment that has no room is left out.
 */
export function summaryInput(task: SummaryInput, maxChars: number): string {
  const newestFirst = [...task.comments].reverse();
  const build = (budget: number): string => {
    const [title = "", description = "", ...bodies] = fitTexts(
      [task.title, task.description, ...newestFirst.map((comment) => comment.body)],
      budget,
    );
    const comments = newestFirst
      .map((comment, index) => ({
        von: comment.author,
        am: comment.at.toISOString().slice(0, 10),
        text: bodies[index] ?? "",
      }))
      .filter((comment) => comment.text !== "")
      .reverse();
    return dataBlock({ titel: title, beschreibung: description, kommentare: comments });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}
