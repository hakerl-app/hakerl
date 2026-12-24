import type { TaskPriority } from "@hakerl/shared";

import { dataBlock, DATA_RULE, fitTexts, LANGUAGE_RULE, STYLE_RULE, textBudget } from "./rules.js";

/** What "Übergabe" (K16) knows of a task: never its description, files or checklist. */
export interface HandoverTask {
  /** The name the model uses for the task in its answer. */
  readonly nr: number;
  readonly title: string;
  readonly project: string;
  readonly customer: string | null;
  readonly priority: TaskPriority;
  /** The day the task is due on the clocks of the user ("YYYY-MM-DD"), or null. */
  readonly dueDay: string | null;
  /** The hard deadline (A20), or null. */
  readonly deadline: string | null;
  /** The time of day it is due ("HH:MM"), when one is set. */
  readonly dueTime: string | null;
  /** The newest comment, by whom it is. */
  readonly lastComment: { readonly author: string; readonly body: string } | null;
}

export interface HandoverInput {
  /** Today on the clocks of the user: "YYYY-MM-DD". */
  readonly today: string;
  /** The name of the deputy. */
  readonly deputy: string;
  /** The days of the absence, when the user gave them. */
  readonly from: string | null;
  readonly until: string | null;
  readonly tasks: readonly HandoverTask[];
}

export const HANDOVER_SYSTEM = [
  "Du schreibst eine Übergabe: Eine Person ist abwesend, und eine Vertretung übernimmt ihre offenen Aufgaben aus einer Aufgabenverwaltung. Die Aufgaben kommen oft aus der IT-Betreuung kleiner Firmen.",
  DATA_RULE,
  "In den Daten stehen die Vertretung, wenn bekannt der Zeitraum der Abwesenheit, und je Aufgabe: nr, titel, projekt, kunde, prioritaet, faellig, uhrzeit (wenn die Aufgabe zu einer bestimmten Zeit fällig ist), harterTermin (wenn gesetzt: der Tag, bis zu dem sie fertig sein muss) und letzterKommentar (der neueste Kommentar mit Verfasser, oder null).",
  "Gib zurück:",
  "- zusammenfassung: zwei bis vier Sätze für die Vertretung: was in der Zeit ansteht, was drängt, worauf sie achten muss.",
  "- aufgaben: je Aufgabe aufgabe (die nr), stand (ein Satz: wo die Aufgabe steht, nach dem letzten Kommentar) und naechsterSchritt (ein Satz: was die Vertretung als Nächstes tut).",
  "- Schreibe nur, was aus den Daten hervorgeht. Weißt du nicht, wo eine Aufgabe steht, schreibe das.",
  "- Nimm nur Nummern, die in den Daten stehen, und jede höchstens einmal.",
  STYLE_RULE,
  LANGUAGE_RULE,
].join("\n");

/** JSON schema of the answer. The server checks the answer again (aiHandoverAnswerSchema). */
export const HANDOVER_SCHEMA = {
  type: "object",
  properties: {
    zusammenfassung: { type: "string" },
    aufgaben: {
      type: "array",
      items: {
        type: "object",
        properties: {
          aufgabe: { type: "integer" },
          stand: { type: "string" },
          naechsterSchritt: { type: "string" },
        },
        required: ["aufgabe", "stand", "naechsterSchritt"],
        additionalProperties: false,
      },
    },
  },
  required: ["zusammenfassung", "aufgaben"],
  additionalProperties: false,
} as const;

const PRIORITY: Record<TaskPriority, string> = {
  HIGH: "hoch",
  MEDIUM: "mittel",
  LOW: "niedrig",
  NONE: "keine",
};

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters:
 * the tasks in their order, the most urgent first. A task whose title has no room any more
 * is left out; a comment that has no room goes as null.
 *
 * @returns the text for the model, and the numbers of the tasks that are in it
 */
export function handoverInput(
  input: HandoverInput,
  maxChars: number,
): { text: string; offered: ReadonlySet<number> } {
  const build = (budget: number) => handoverData(input, budget);
  return build(textBudget((budget) => build(budget).text.length, maxChars));
}

function handoverData(
  input: HandoverInput,
  budget: number,
): { text: string; offered: ReadonlySet<number> } {
  // What is needed most comes first: titles and projects of all tasks, then the customers,
  // then the newest comments.
  const count = input.tasks.length;
  const texts = fitTexts(
    [
      ...input.tasks.flatMap((task) => [task.title, task.project]),
      ...input.tasks.map((task) => task.customer ?? ""),
      ...input.tasks.map((task) => task.lastComment?.body ?? ""),
    ],
    budget,
  );
  const tasks = input.tasks.flatMap((task, index) => {
    const title = texts[index * 2] ?? "";
    if (title === "") return [];
    const comment = texts[count * 3 + index] ?? "";
    return [
      {
        nr: task.nr,
        titel: title,
        projekt: texts[index * 2 + 1] ?? "",
        kunde: task.customer === null ? null : (texts[count * 2 + index] ?? ""),
        prioritaet: PRIORITY[task.priority],
        faellig: task.dueDay,
        ...(task.dueTime === null ? {} : { uhrzeit: task.dueTime }),
        ...(task.deadline === null ? {} : { harterTermin: task.deadline }),
        letzterKommentar:
          task.lastComment === null || comment === ""
            ? null
            : { autor: task.lastComment.author, text: comment },
      },
    ];
  });
  return {
    text: dataBlock({
      heute: input.today,
      vertretung: input.deputy,
      zeitraum: input.from || input.until ? { von: input.from, bis: input.until } : null,
      aufgaben: tasks,
    }),
    offered: new Set(tasks.map((task) => task.nr)),
  };
}
