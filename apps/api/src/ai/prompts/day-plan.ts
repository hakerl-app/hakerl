import { type AiTone, daysBetween, type TaskPriority } from "@hakerl/shared";

import { dataBlock, DATA_RULE, fitTexts, STYLE_RULE, textBudget } from "./rules.js";

/** What "Tagesplan" (K4) knows of a task (spec 6.3). */
export interface DayPlanTask {
  /** The name the model uses for the task in its answer. */
  readonly nr: number;
  readonly title: string;
  readonly project: string;
  readonly priority: TaskPriority;
  readonly starred: boolean;
  /** The day the task is due on the clocks of the user ("YYYY-MM-DD"), or null. */
  readonly dueDay: string | null;
  /** The hard deadline (A20), or null. */
  readonly deadline: string | null;
  /** The time of day it is due ("HH:MM"), when one is set. */
  readonly dueTime: string | null;
  /** The user has put the task on today's list already. */
  readonly onList: boolean;
}

export interface DayPlanInput {
  /** Today on the clocks of the user: "YYYY-MM-DD". */
  readonly today: string;
  readonly tasks: readonly DayPlanTask[];
  /** K17: how many open tasks the user sees overdue, and how many lie in their inbox. */
  readonly overdue: number;
  readonly inbox: number;
}

/**
 * The tones of the greeting (K17), as fixed texts: the user chooses one, never writes one.
 * The tone changes only the words of the greeting.
 */
export const DAY_PLAN_TONES: Record<AiTone, string> = {
  FACTUAL: "Ton der Begrüßung: sachlich und professionell. Freundlich, klar und ohne Übertreibung.",
  SERGEANT:
    "Ton der Begrüßung: strenger Feldwebel. Knapp, fordernd, im Befehlston, gern mit Wendungen wie „Antreten!“ oder „Abmarsch!“. Streng in der Sache, nie gegen die Person.",
  CYNIC:
    "Ton der Begrüßung: zynischer Tech-Lead. Trocken, ironisch und ein wenig müde von Technik und Terminen, aber hilfsbereit. Der Spott gilt Dingen und Umständen, nie Menschen.",
  ZEN: "Ton der Begrüßung: Zen-Meister. Ruhig und gelassen, mit einfachen Bildern aus der Natur. Kein Druck, nur Klarheit.",
};

const TONE_LIMITS =
  "Der Ton gilt nur für die Begrüßung. Kein Ton beleidigt, flucht oder wertet Personen ab. Die Begründungen bleiben sachlich.";

/** The instructions for "Tagesplan" (K4) with the greeting in the chosen tone (K17). */
export function dayPlanSystem(tone: AiTone): string {
  return [...DAY_PLAN_BASE, DAY_PLAN_TONES[tone], TONE_LIMITS].join("\n");
}

const DAY_PLAN_BASE = [
  "Du planst den Arbeitstag einer Person. Du bekommst ihre offenen Aufgaben aus einer Aufgabenverwaltung und schlägst vor, welche davon sie heute erledigt und in welcher Reihenfolge.",
  DATA_RULE,
  "In den Daten stehen außerdem ueberfaellig (die Zahl der überfälligen Aufgaben der Person) und eigene (die Zahl der offenen Aufgaben in ihrer Liste „Meine Aufgaben“).",
  "Zu jeder Aufgabe steht in den Daten: nr, titel, projekt, prioritaet (hoch, mittel, niedrig oder keine), wichtig (von der Person mit einem Stern markiert), faellig (Datum oder null), uhrzeit (wenn die Aufgabe zu einer bestimmten Zeit fällig ist), tageBisFaellig (negativ heißt überfällig, 0 heißt heute fällig, null heißt ohne Termin) und vorgemerkt (die Person hat die Aufgabe selbst schon für heute vorgesehen).",
  "Gib zurück:",
  "- begruessung: höchstens drei Sätze, die den Tag eröffnen. Sie nennen die Zahl der überfälligen Aufgaben und die Zahl der Aufgaben in „Meine Aufgaben“.",
  "- reihenfolge: die Aufgaben für heute, die erste zuerst. Je Eintrag aufgabe (die nr der Aufgabe) und begruendung (ein kurzer Satz: warum heute, warum an dieser Stelle).",
  "So wählst du aus:",
  "- Der Tag muss zu schaffen sein. Schätze den Aufwand jeder Aufgabe aus ihrem Titel. In der Regel passen fünf bis acht Aufgaben in einen Tag, bei großen Aufgaben weniger, nie mehr als zwölf.",
  "- Zuerst kommt, was überfällig oder heute fällig ist, dann hohe Priorität und Wichtiges, dann was in den nächsten Tagen fällig wird. Eine Aufgabe mit Uhrzeit steht so, dass sie rechtzeitig fertig wird.",
  "- harterTermin ist der Tag, bis zu dem die Aufgabe fertig sein muss. Heute oder morgen heißt: Sie gehört nach vorne.",
  "- Was die Person vorgemerkt hat, gehört in den Plan, solange der Tag zu schaffen bleibt.",
  "- Nimm nur Nummern, die in den Daten stehen, und jede höchstens einmal.",
  STYLE_RULE,
  "Schreibe Begrüßung und Begründungen in der Sprache, in der die Aufgaben geschrieben sind. Ist das nicht zu erkennen, schreibe auf Deutsch.",
];

/** JSON schema of the answer (spec 6.3). The server checks the answer again. */
export const DAY_PLAN_SCHEMA = {
  type: "object",
  properties: {
    begruessung: { type: "string" },
    reihenfolge: {
      type: "array",
      items: {
        type: "object",
        properties: { aufgabe: { type: "integer" }, begruendung: { type: "string" } },
        required: ["aufgabe", "begruendung"],
        additionalProperties: false,
      },
    },
  },
  required: ["begruessung", "reihenfolge"],
  additionalProperties: false,
} as const;

const PRIORITY: Record<TaskPriority, string> = {
  HIGH: "hoch",
  MEDIUM: "mittel",
  LOW: "niedrig",
  NONE: "keine",
};
const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters:
 * the tasks in their order, each with title and project. A task whose title has no room any
 * more is left out.
 *
 * @returns the text for the model, and the numbers of the tasks that are in it
 */
export function dayPlanInput(
  input: DayPlanInput,
  maxChars: number,
): { text: string; offered: ReadonlySet<number> } {
  const build = (budget: number) => dayPlanData(input, budget);
  return build(textBudget((budget) => build(budget).text.length, maxChars));
}

function dayPlanData(
  input: DayPlanInput,
  budget: number,
): { text: string; offered: ReadonlySet<number> } {
  const texts = fitTexts(
    input.tasks.flatMap((task) => [task.title, task.project]),
    budget,
  );
  const tasks = input.tasks.flatMap((task, index) => {
    const title = texts[index * 2] ?? "";
    if (title === "") return [];
    return [
      {
        nr: task.nr,
        titel: title,
        projekt: texts[index * 2 + 1] ?? "",
        prioritaet: PRIORITY[task.priority],
        wichtig: task.starred,
        faellig: task.dueDay,
        ...(task.dueTime === null ? {} : { uhrzeit: task.dueTime }),
        ...(task.deadline === null ? {} : { harterTermin: task.deadline }),
        tageBisFaellig: task.dueDay === null ? null : daysBetween(input.today, task.dueDay),
        vorgemerkt: task.onList,
      },
    ];
  });
  const weekday = WEEKDAYS[new Date(`${input.today}T00:00:00.000Z`).getUTCDay()] ?? "";
  return {
    text: dataBlock({
      heute: input.today,
      wochentag: weekday,
      ueberfaellig: input.overdue,
      eigene: input.inbox,
      aufgaben: tasks,
    }),
    offered: new Set(tasks.map((task) => task.nr)),
  };
}
