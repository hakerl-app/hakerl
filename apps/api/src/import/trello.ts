import {
  COLUMN_LIMIT_MAX,
  dateInZone,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_TASKS,
  IMPORT_PER_TASK,
  type ImportPlan,
  type ImportTask,
  isWebAddress,
  type Language,
  LINK_URL_MAX,
  type ProjectColor,
  timeInZone,
} from "@hakerl/shared";
import { z } from "zod";

import { clean, ImportRefused, Notes } from "./notes.js";

/**
 * The JSON export of a Trello board (F3) turned into a plan of Hakerl: lists → columns,
 * cards → tasks, `dueComplete` → done, `due` with its time in the user's time zone, `start`,
 * checklists → subtasks, labels (one without a name is named after its colour), members,
 * comments, and attachments as links when they have an http(s) address. Archived cards and
 * lists are left out, with a note. Unknown fields are ignored.
 */
const id = z.string();
const boardSchema = z.object({
  name: z.string(),
  /** The background of the board: a colour name, or the id of a picture. */
  prefs: z.object({ background: z.string().nullable().optional() }).nullable().optional(),
  lists: z.array(
    z.object({
      id,
      name: z.string(),
      closed: z.boolean().optional(),
      pos: z.number().optional(),
      /** The limit of cards of a list (C13), as a number or a numeric text. */
      softLimit: z.union([z.number(), z.string()]).nullable().optional(),
    }),
  ),
  cards: z.array(
    z.object({
      id,
      name: z.string().optional(),
      desc: z.string().optional(),
      idList: z.string(),
      closed: z.boolean().optional(),
      pos: z.number().optional(),
      due: z.string().nullable().optional(),
      start: z.string().nullable().optional(),
      dueComplete: z.boolean().optional(),
      idLabels: z.array(z.string()).optional(),
      idMembers: z.array(z.string()).optional(),
      attachments: z
        .array(
          z.object({
            name: z.string().nullable().optional(),
            url: z.string().nullable().optional(),
            isUpload: z.boolean().optional(),
          }),
        )
        .optional(),
    }),
  ),
  labels: z
    .array(
      z.object({
        id,
        name: z.string().nullable().optional(),
        color: z.string().nullable().optional(),
      }),
    )
    .optional(),
  members: z
    .array(
      z.object({ id, fullName: z.string().nullable().optional(), username: z.string().optional() }),
    )
    .optional(),
  checklists: z
    .array(
      z.object({
        idCard: z.string(),
        pos: z.number().optional(),
        checkItems: z
          .array(
            z.object({
              name: z.string(),
              state: z.string().optional(),
              pos: z.number().optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  actions: z
    .array(
      z.object({
        type: z.string(),
        date: z.string().optional(),
        data: z
          .object({ text: z.string().optional(), card: z.object({ id: z.string() }).optional() })
          .optional(),
        memberCreator: z
          .object({ fullName: z.string().nullable().optional() })
          .nullable()
          .optional(),
      }),
    )
    .optional(),
});

type Board = z.infer<typeof boardSchema>;

/** The ten colours of Trello on the five of Hakerl, and their names for nameless labels. */
const COLORS: Record<string, { color: string; name: Record<Language, string> }> = {
  green: { color: "gruen", name: { de: "Grün", en: "Green" } },
  lime: { color: "gruen", name: { de: "Hellgrün", en: "Light green" } },
  yellow: { color: "bernstein", name: { de: "Gelb", en: "Yellow" } },
  orange: { color: "bernstein", name: { de: "Orange", en: "Orange" } },
  red: { color: "rot", name: { de: "Rot", en: "Red" } },
  pink: { color: "rot", name: { de: "Pink", en: "Pink" } },
  purple: { color: "violett", name: { de: "Lila", en: "Purple" } },
  blue: { color: "blau", name: { de: "Blau", en: "Blue" } },
  sky: { color: "blau", name: { de: "Himmelblau", en: "Sky blue" } },
  black: { color: "violett", name: { de: "Schwarz", en: "Black" } },
};
const byPos = <T extends { pos?: number | undefined }>(a: T, b: T) => (a.pos ?? 0) - (b.pos ?? 0);

/** An instant of Trello, or null for none or one that is no date (or lies beyond 1900 to 2200). */
function instantOf(value: string | null | undefined, notes: Notes): Date | null {
  if (!value) return null;
  const instant = new Date(value);
  const year = instant.getUTCFullYear();
  if (Number.isNaN(instant.getTime()) || year < 1900 || year > 2200) {
    notes.add("DATE_UNREADABLE");
    return null;
  }
  return instant;
}

/**
 * @param data the board as parsed from its JSON file
 * @param timeZone the user's: a due time of Trello is an instant, Hakerl keeps day and time
 */
export function readTrello(data: unknown, timeZone: string, language: Language): ImportPlan {
  const parsed = boardSchema.safeParse(data);
  if (!parsed.success) throw new ImportRefused("NOT_TRELLO");
  const board = parsed.data;
  const notes = new Notes();
  const lists = board.lists.filter((list) => !list.closed).sort(byPos);
  if (lists.length > IMPORT_MAX_COLUMNS) {
    throw new ImportRefused("TOO_MANY_COLUMNS", { max: IMPORT_MAX_COLUMNS });
  }
  const columnOf = new Map(lists.map((list, index) => [list.id, index]));
  const open = board.cards.filter((card) => !card.closed && columnOf.has(card.idList));
  notes.add("ARCHIVED_DROPPED", board.cards.length - open.length);
  const cards = open.sort(
    (a, b) => (columnOf.get(a.idList) ?? 0) - (columnOf.get(b.idList) ?? 0) || byPos(a, b),
  );
  const labels = new Map(
    (board.labels ?? []).map((label) => {
      const base = (label.color ?? "").replace(/_(dark|light)$/, "");
      const known = COLORS[base];
      const own = clean(label.name);
      const name = own === "" ? (known?.name[language] ?? "Label") : own;
      return [label.id, { name: notes.cut(name, "label"), color: known?.color ?? "blau" }];
    }),
  );
  const members = new Map(
    (board.members ?? []).map((member) => [
      member.id,
      clean(member.fullName) || clean(member.username),
    ]),
  );
  // Checklists and comments by card, once: no search through all of them for each card. A
  // card takes its group out, so a file that repeats a card id cannot make it count twice.
  const checklistsOf = new Map<string, NonNullable<Board["checklists"]>>();
  for (const list of board.checklists ?? []) {
    const found = checklistsOf.get(list.idCard);
    if (found) found.push(list);
    else checklistsOf.set(list.idCard, [list]);
  }
  const commentsOf = new Map<string, NonNullable<Board["actions"]>>();
  for (const action of board.actions ?? []) {
    const cardId = action.data?.card?.id;
    if (action.type !== "commentCard" || cardId === undefined) continue;
    if (clean(action.data?.text) === "") continue;
    const found = commentsOf.get(cardId);
    if (found) found.push(action);
    else commentsOf.set(cardId, [action]);
  }
  const tasks: ImportTask[] = [];
  for (const card of cards) {
    const title = clean(card.name);
    if (title === "") {
      notes.add("UNTITLED_SKIPPED");
      continue;
    }
    if (tasks.length >= IMPORT_MAX_TASKS) {
      throw new ImportRefused("TOO_MANY_TASKS", { max: IMPORT_MAX_TASKS });
    }
    const due = instantOf(card.due, notes);
    const startAt = instantOf(card.start, notes);
    const dueDate = due ? dateInZone(due, timeZone) : null;
    let start = startAt ? dateInZone(startAt, timeZone) : null;
    if (start !== null && dueDate !== null && start > dueDate) {
      notes.add("START_AFTER_DUE");
      start = null;
    }
    const ownLists = checklistsOf.get(card.id) ?? [];
    checklistsOf.delete(card.id);
    const checkItems = ownLists
      .sort(byPos)
      .flatMap((list) => [...(list.checkItems ?? [])].sort(byPos))
      .filter((item) => clean(item.name) !== "");
    const comments = (commentsOf.get(card.id) ?? []).sort((a, b) =>
      (a.date ?? "").localeCompare(b.date ?? ""),
    );
    commentsOf.delete(card.id);
    const attachments = card.attachments ?? [];
    const links = attachments.filter(
      (entry) => entry.url && entry.url.length <= LINK_URL_MAX && isWebAddress(entry.url),
    );
    notes.add("ATTACHMENTS_AS_LINKS", links.filter((entry) => entry.isUpload).length);
    notes.add("ITEMS_DROPPED", attachments.length - links.length);
    const labelList = [
      ...new Map(
        (card.idLabels ?? [])
          .map((labelId) => labels.get(labelId))
          .filter((label) => label !== undefined)
          .map((label) => [label.name.toLowerCase(), label]),
      ).values(),
    ];
    tasks.push({
      title: notes.cut(title, "title"),
      description: notes.cut((card.desc ?? "").trim(), "description"),
      column: columnOf.get(card.idList) ?? 0,
      done: card.dueComplete === true,
      due: due && dueDate ? { date: dueDate, time: timeInZone(due, timeZone) } : null,
      start,
      priority: "NONE",
      starred: false,
      labels: notes.keep(labelList, IMPORT_PER_TASK.labels),
      people: notes
        .keep(
          (card.idMembers ?? [])
            .map((memberId) => members.get(memberId) ?? "")
            .filter((name) => name !== ""),
          IMPORT_PER_TASK.people,
        )
        .map((name) => ({ name: notes.cut(name, "personName"), email: null })),
      subtasks: notes.keep(checkItems, IMPORT_PER_TASK.subtasks).map((item) => ({
        title: notes.cut(clean(item.name), "subtask"),
        done: item.state === "complete",
      })),
      comments: notes.keep(comments, IMPORT_PER_TASK.comments).map((action) => ({
        author: notes.cut(clean(action.memberCreator?.fullName) || "?", "personName"),
        at: action.date ?? new Date(0).toISOString(),
        text: notes.cut((action.data?.text ?? "").trim(), "comment"),
      })),
      links: notes.keep(links, IMPORT_PER_TASK.links).map((entry) => ({
        url: entry.url ?? "",
        title: clean(entry.name) ? notes.cut(clean(entry.name), "linkTitle") : null,
      })),
    });
  }
  if (tasks.length === 0) throw new ImportRefused("NO_TASKS");
  return {
    source: "trello",
    name: notes.cut(clean(board.name) || "Trello", "projectName"),
    columns: lists.map((list) => notes.cut(clean(list.name) || "Liste", "columnName")),
    columnLimits: lists.map((list) => {
      if (list.softLimit === null || list.softLimit === undefined || list.softLimit === "") {
        return null;
      }
      const limit = Number(list.softLimit);
      if (Number.isInteger(limit) && limit >= 1 && limit <= COLUMN_LIMIT_MAX) return limit;
      notes.add("LIMIT_DROPPED");
      return null;
    }),
    color: boardColor(board.prefs?.background, notes),
    tasks,
    notes: notes.list(),
  };
}

/** The colours of a Trello board that a project can have (C15); red and the rest cannot. */
const TRELLO_COLORS: Readonly<Record<string, ProjectColor>> = {
  blue: "blau",
  green: "gruen",
  orange: "bernstein",
  purple: "violett",
};

/** The colour of the project from the background of the board, or none with a note. */
function boardColor(background: string | null | undefined, notes: Notes): ProjectColor | null {
  if (!background) return null;
  const color = Object.hasOwn(TRELLO_COLORS, background) ? TRELLO_COLORS[background] : undefined;
  if (color) return color;
  notes.add("COLOR_DROPPED");
  return null;
}
