import { AI_EXTEND_TASKS } from "@hakerl/shared";

import { dataBlock, DATA_RULE, fitTexts, STYLE_RULE, textBudget } from "./rules.js";

/** One task of a project as the model reads it. */
export interface BoardTask {
  readonly title: string;
  readonly column: string;
  readonly done: boolean;
  /** "YYYY-MM-DD" on the clocks of the user, or null. */
  readonly due: string | null;
  readonly priority: string;
  readonly milestone: boolean;
  /** Whether anybody is responsible; never who. */
  readonly assigned: boolean;
  /** Days since the task was last changed. */
  readonly idleDays: number;
}

/** What "Aufgaben ergänzen" (K18) and "Stand" (K19) know of a project or list. */
export interface BoardData {
  readonly today: string;
  readonly name: string;
  readonly list: boolean;
  /** The columns for open tasks, from left to right. */
  readonly columns: readonly string[];
  readonly openCount: number;
  readonly doneCount: number;
  /** The open tasks in the order of the board, then the latest done ones. */
  readonly tasks: readonly BoardTask[];
}

const LANGUAGE =
  "Antworte in der Sprache, in der die Aufgaben des Projekts geschrieben sind. Ist das nicht zu erkennen, antworte auf Deutsch.";
const SOURCE =
  "Du bekommst den Namen, die Spalten und die Aufgaben eines Projekts oder einer Liste aus einer Aufgabenverwaltung. Die Projekte kommen oft aus der IT-Betreuung kleiner Firmen. Sind nicht alle Aufgaben dabei, steht unter nichtGezeigt, wie viele fehlen.";

export const EXTEND_SYSTEM = [
  `Du ergänzt ein bestehendes Projekt um Aufgaben, die noch fehlen. ${SOURCE}`,
  DATA_RULE,
  "Unter wunsch steht vielleicht, worum es der Person geht. Ist der Wunsch leer, schlage vor, was nach dem Stand des Projekts offensichtlich fehlt.",
  "Gib zurück:",
  `- aufgaben: höchstens ${String(AI_EXTEND_TASKS)}, lieber wenige gute, in der Reihenfolge, in der man sie angeht. Schlage nichts vor, was es als Aufgabe schon gibt, auch nicht mit anderen Worten. Je Aufgabe: titel (nennt eine Tätigkeit), beschreibung (ein bis drei Sätze, oder leer), spalte (der Name einer der Spalten aus den Daten, meist die erste), faelligInTagen (ganze Zahl: in so vielen Tagen ab heute; null, wenn sich kein Termin ergibt) und unteraufgaben (kurze Schritte, höchstens acht; leer, wenn die Aufgabe keine braucht).`,
  "Fehlt nichts, ist die Liste leer.",
  STYLE_RULE,
  LANGUAGE,
].join("\n");

export const PROJECT_STATUS_SYSTEM = [
  `Du beschreibst, wie ein Projekt steht. ${SOURCE}`,
  DATA_RULE,
  "Gib zurück:",
  "- stand: zwei bis vier Sätze. Was ist geschafft, was läuft, wie viel ist offen?",
  "- auffaelligkeiten: höchstens fünf kurze Punkte, die Aufmerksamkeit brauchen, zum Beispiel überfällig, lange nicht geändert (tageOhneAenderung), wichtig und ohne Termin, ohne zuständige Person. Nenne die Aufgabe beim Titel. Leer, wenn nichts auffällt.",
  "- naechsteSchritte: höchstens fünf kurze Punkte, was als Nächstes sinnvoll ist, das Dringendste zuerst.",
  STYLE_RULE,
  LANGUAGE,
].join("\n");

const DUE = { anyOf: [{ type: "integer" }, { type: "null" }] } as const;

/** JSON schemas of the answers (spec 6.3). The server checks the answers again. */
export const EXTEND_SCHEMA = {
  type: "object",
  properties: {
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
  },
  required: ["aufgaben"],
  additionalProperties: false,
} as const;

export const PROJECT_STATUS_SCHEMA = {
  type: "object",
  properties: {
    stand: { type: "string" },
    auffaelligkeiten: { type: "array", items: { type: "string" } },
    naechsteSchritte: { type: "array", items: { type: "string" } },
  },
  required: ["stand", "auffaelligkeiten", "naechsteSchritte"],
  additionalProperties: false,
} as const;

/** A title of a task as the model gets it: enough to know the task by. */
const TITLE_CHARS = 120;

/**
 * The data block with as many tasks as fit into `maxChars`: the open ones first, in the order
 * of the board. A task is given whole or left out, and what is left out is counted.
 */
function withTasks(
  board: BoardData,
  maxChars: number,
  frame: Readonly<Record<string, unknown>>,
  taskData: (task: BoardTask) => unknown,
): string {
  const build = (count: number) =>
    dataBlock({
      heute: board.today,
      ...frame,
      name: board.name,
      art: board.list ? "Liste" : "Projekt",
      spalten: board.columns,
      offen: board.openCount,
      erledigt: board.doneCount,
      nichtGezeigt: board.openCount + board.doneCount - count,
      aufgaben: board.tasks.slice(0, count).map(taskData),
    });
  let count = board.tasks.length;
  let block = build(count);
  while (block.length > maxChars && count > 0) {
    count = Math.min(count - 1, Math.floor((count * maxChars) / block.length));
    block = build(count);
  }
  return block;
}

/** The data for "Aufgaben ergänzen" (K18): the wish first, then the project. */
export function extendInput(board: BoardData, wish: string, maxChars: number): string {
  const build = (budget: number) =>
    withTasks(board, maxChars, { wunsch: fitTexts([wish], budget)[0] ?? "" }, (task) => ({
      titel: task.title.slice(0, TITLE_CHARS),
      spalte: task.column,
      erledigt: task.done,
      faellig: task.due,
    }));
  return build(textBudget((budget) => build(budget).length, maxChars));
}

/** The data for "Stand" (K19). */
export function projectStatusInput(board: BoardData, maxChars: number): string {
  return withTasks(board, maxChars, {}, (task) => ({
    titel: task.title.slice(0, TITLE_CHARS),
    spalte: task.column,
    erledigt: task.done,
    faellig: task.due,
    prioritaet: task.priority,
    meilenstein: task.milestone,
    zugewiesen: task.assigned,
    tageOhneAenderung: task.idleDays,
  }));
}
