import { dataBlock, DATA_RULE, fitTexts, LANGUAGE_RULE, STYLE_RULE, textBudget } from "./rules.js";

/** One of the two tasks for "Zusammenführen" (K14): never attachments. */
export interface MergePart {
  readonly title: string;
  readonly description: string;
  readonly subtasks: readonly { readonly title: string; readonly done: boolean }[];
  readonly comments: readonly { readonly author: string; readonly body: string }[];
}

export const MERGE_SYSTEM = [
  "Du führst zwei Aufgaben aus einer Aufgabenverwaltung zu einer zusammen. Beide beschreiben dieselbe oder eng verwandte Arbeit. Die Aufgaben kommen oft aus der IT-Betreuung kleiner Firmen.",
  DATA_RULE,
  "Das Ziel bleibt bestehen; die Quelle geht in ihm auf.",
  "Gib zurück:",
  "- titel: ein kurzer Titel, der beide Aufgaben abdeckt.",
  "- beschreibung: eine Beschreibung, die alles Wichtige aus beiden Beschreibungen und den Kommentaren enthält, ohne Doppeltes. Markdown ist erlaubt.",
  "- unteraufgaben: die Unteraufgaben beider Aufgaben ohne Doppeltes, in einer sinnvollen Reihenfolge, je mit titel und erledigt. Was in einer der beiden erledigt ist, bleibt erledigt.",
  "- offenePunkte: Widersprüche oder offene Fragen zwischen den beiden, je ein kurzer Satz. Leer, wenn es keine gibt.",
  STYLE_RULE,
  LANGUAGE_RULE,
].join("\n");

/** JSON schema of the answer. The server checks the answer again (aiMergeSchema). */
export const MERGE_SCHEMA = {
  type: "object",
  properties: {
    titel: { type: "string" },
    beschreibung: { type: "string" },
    unteraufgaben: {
      type: "array",
      items: {
        type: "object",
        properties: { titel: { type: "string" }, erledigt: { type: "boolean" } },
        required: ["titel", "erledigt"],
        additionalProperties: false,
      },
    },
    offenePunkte: { type: "array", items: { type: "string" } },
  },
  required: ["titel", "beschreibung", "unteraufgaben", "offenePunkte"],
  additionalProperties: false,
} as const;

/**
 * Cuts texts to share `limit` characters fairly: each gets an equal part, and what one does
 * not need goes to the others. A cut text ends with "…"; one without room is "".
 */
function fitFairly(texts: readonly string[], limit: number): string[] {
  const given = texts.map(() => 0);
  let room = Math.max(0, limit);
  let open = texts.flatMap((text, index) => (text.length > 0 ? [index] : []));
  while (room > 0 && open.length > 0) {
    const share = Math.max(1, Math.floor(room / open.length));
    for (const index of open) {
      const add = Math.min(share, (texts[index]?.length ?? 0) - (given[index] ?? 0), room);
      given[index] = (given[index] ?? 0) + add;
      room -= add;
    }
    open = open.filter((index) => (given[index] ?? 0) < (texts[index]?.length ?? 0));
  }
  return texts.map((text, index) => {
    const room = given[index] ?? 0;
    if (room >= text.length) return text;
    return room > 1 ? `${text.slice(0, room - 1)}…` : "";
  });
}

/**
 * The data for the model, cut so that the whole block has at most `maxChars` characters.
 * What is needed most gets its room first, for both tasks alike: the two titles, then the two
 * descriptions (sharing their room fairly), then the checklists, then the comments, the
 * newest first. A long target can so never push the source out.
 */
export function mergeInput(target: MergePart, source: MergePart, maxChars: number): string {
  const parts = [target, source] as const;
  const newest = (part: MergePart) => [...part.comments].reverse();
  const used = (texts: readonly string[]) => texts.reduce((sum, text) => sum + text.length, 0);
  const build = (budget: number): string => {
    const titles = fitTexts(
      parts.map((part) => part.title),
      budget,
    );
    let room = budget - used(titles);
    const descriptions = fitFairly(
      parts.map((part) => part.description),
      room,
    );
    room -= used(descriptions);
    const subtasks = fitTexts(
      parts.flatMap((part) => part.subtasks.map((subtask) => subtask.title)),
      room,
    );
    room -= used(subtasks);
    const comments = fitTexts(
      parts.flatMap((part) => newest(part).map((comment) => comment.body)),
      room,
    );
    const take = (part: MergePart, index: 0 | 1) => {
      const subtaskStart = index === 0 ? 0 : target.subtasks.length;
      const commentStart = index === 0 ? 0 : target.comments.length;
      return {
        titel: titles[index] ?? "",
        beschreibung: descriptions[index] ?? "",
        unteraufgaben: part.subtasks
          .map((subtask, at) => ({
            titel: subtasks[subtaskStart + at] ?? "",
            erledigt: subtask.done,
          }))
          .filter((subtask) => subtask.titel !== ""),
        kommentare: newest(part)
          .map((comment, at) => ({
            autor: comment.author,
            text: comments[commentStart + at] ?? "",
          }))
          .filter((comment) => comment.text !== "")
          .reverse(),
      };
    };
    return dataBlock({ ziel: take(target, 0), quelle: take(source, 1) });
  };
  return build(textBudget((budget) => build(budget).length, maxChars));
}
